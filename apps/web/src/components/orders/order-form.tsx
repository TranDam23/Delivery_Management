// Biểu mẫu tạo đơn.

"use client";

import { ArrowLeft, CheckCircle2, MapPin, Plus, Truck } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ContactType,
  canBeReceiver,
  canBeSender,
  normalizePhone,
  type Address,
  type ContactWithDefaultAddress,
  type Paginated,
} from "@delivery/shared";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { useAuthSession } from "@/components/auth/auth-session-provider";
import { Button, buttonClassName } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { AddressLocationFields } from "@/components/locations/address-location-fields";
import { AddressMapPicker, type AddressMapValue } from "@/components/locations/address-map-picker";
import { ContactAddressSelector } from "@/components/contacts/contact-address-selector";
import { apiFetch, getToken } from "@/lib/api-client";
import { ItemTypeField } from "@/components/orders/item-type-field";
import { Modal } from "@/components/ui/modal";
import { DIMENSIONS_REQUIRED_MESSAGE, dimensionsRequired, WEIGHT_REQUIRED_MESSAGE } from "@/lib/item-types";
import { ShippingPaymentFields } from "@/components/payments/shipping-payment-fields";
import { PrepaymentModal } from "@/components/payments/prepayment-modal";
import { usePaymentAvailability } from "@/lib/use-payment-availability";
import { requiresPrepayment, type ShippingFeePayer, type ShippingPaymentMethod } from "@/lib/shipping-payment";
import { describeQuote, useShippingQuote } from "@/lib/use-shipping-quote";

interface FormState {
  senderId: string;
  receiverId: string;
  serviceType: string;
  itemName: string;
  itemType: string;
  quantity: string;
  weight: string;
  length: string;
  width: string;
  height: string;
  declaredValue: string;
  itemNote: string;
  codAmount: string;
  note: string;
}

type ContactSource = "addressBook" | "manual";

interface ManualContactForm extends AddressMapValue {
  name: string;
  phone: string;
  email: string;
  addressLine: string;
  ward: string;
  district: string;
  province: string;
}

const EMPTY_MANUAL_CONTACT: ManualContactForm = {
  name: "",
  phone: "",
  email: "",
  addressLine: "",
  ward: "",
  district: "",
  province: "",
  latitude: null,
  longitude: null,
  place_id: null,
  formatted_address: null,
  location_source: null,
};
const EMPTY_ADDRESS_PIN: AddressMapValue = {
  latitude: null,
  longitude: null,
  place_id: null,
  formatted_address: null,
  location_source: null,
};

const INITIAL_FORM: FormState = {
  senderId: "",
  receiverId: "",
  serviceType: "standard",
  itemName: "",
  itemType: "",
  quantity: "1",
  weight: "",
  length: "",
  width: "",
  height: "",
  declaredValue: "",
  itemNote: "",
  codAmount: "0",
  note: "",
};

const CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY = "delivertrust:create-order-idempotency-attempt";
const CREATE_ORDER_IDEMPOTENCY_SNAPSHOT_STORAGE_KEY = "delivertrust:create-order-idempotency-snapshot";
const ORDER_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;

interface LegacyStoredOrderAttempt {
  kind: "legacy";
  key: string;
  fingerprint?: string;
}

interface StoredOrderAttemptSnapshot {
  kind: "snapshot";
  key: string;
  userFingerprint: string;
  formFingerprint: string;
  requestFingerprint: string;
  requestBody: string;
  createdAt: number;
  expired: boolean;
}

interface StoredOrderAttemptHeader {
  kind: "header";
  state: "preparing" | "ready";
  key: string;
  userFingerprint: string;
  formFingerprint: string;
  createdAt: number;
}

interface UnreadableStoredOrderAttempt {
  kind: "unreadable";
  key?: string;
}

type StoredOrderAttempt =
  | LegacyStoredOrderAttempt
  | StoredOrderAttemptHeader
  | StoredOrderAttemptSnapshot
  | UnreadableStoredOrderAttempt;

interface AttemptResolutionPrompt {
  key?: string;
  canConfirm?: boolean;
  message: string;
}

const ORDER_ATTEMPT_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_ATTEMPT_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;
const ORDER_ATTEMPT_USER_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Đọc và kiểm tra dữ liệu đã lưu. */
function parseStoredOrderAttempt(raw: string): StoredOrderAttempt {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unreadable" };
  }

  if (!isRecord(parsed)) return { kind: "unreadable" };
  const record = parsed;
  const key = typeof record.key === "string" && ORDER_ATTEMPT_KEY_PATTERN.test(record.key)
    ? record.key
    : undefined;

  if (
    record.version === 2
    && key
    && typeof record.userFingerprint === "string"
    && ORDER_ATTEMPT_USER_FINGERPRINT_PATTERN.test(record.userFingerprint)
    && typeof record.formFingerprint === "string"
    && ORDER_ATTEMPT_FINGERPRINT_PATTERN.test(record.formFingerprint)
    && typeof record.createdAt === "number"
    && Number.isSafeInteger(record.createdAt)
    && record.createdAt > 0
    && record.createdAt <= Date.now()
  ) {
    if (record.state === "preparing") {
      return {
        kind: "header",
        state: "preparing",
        key,
        userFingerprint: record.userFingerprint,
        formFingerprint: record.formFingerprint,
        createdAt: record.createdAt,
      };
    }

    if (
      record.state === "ready"
      && typeof record.requestFingerprint === "string"
      && ORDER_ATTEMPT_FINGERPRINT_PATTERN.test(record.requestFingerprint)
      && typeof record.requestBody === "string"
    ) {
      return {
        kind: "snapshot",
        key,
        userFingerprint: record.userFingerprint,
        formFingerprint: record.formFingerprint,
        requestFingerprint: record.requestFingerprint,
        requestBody: record.requestBody,
        createdAt: record.createdAt,
        expired: Date.now() - record.createdAt > ORDER_ATTEMPT_TTL_MS,
      };
    }

    if (record.state === "ready") {
      return {
        kind: "header",
        state: "ready",
        key,
        userFingerprint: record.userFingerprint,
        formFingerprint: record.formFingerprint,
        createdAt: record.createdAt,
      };
    }
  }

  if (key && record.version === 1) {
    const fingerprint = typeof record.fingerprint === "string"
      ? record.fingerprint
      : typeof record.requestFingerprint === "string"
      ? record.requestFingerprint
      : undefined;
    return { kind: "legacy", key, ...(fingerprint ? { fingerprint } : {}) };
  }

  if (
    key
    && typeof record.fingerprint === "string"
    && ORDER_ATTEMPT_FINGERPRINT_PATTERN.test(record.fingerprint)
  ) {
    return { kind: "legacy", key, fingerprint: record.fingerprint };
  }

  return { kind: "unreadable", ...(key ? { key } : {}) };
}

/** Đọc lần tạo đơn đã lưu. */
function readStoredOrderAttempt(): StoredOrderAttempt | null {
  const storageKeys = [
    { getStorage: () => window.sessionStorage, key: CREATE_ORDER_IDEMPOTENCY_SNAPSHOT_STORAGE_KEY },
    { getStorage: () => window.sessionStorage, key: CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY },
    { getStorage: () => window.localStorage, key: CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY },
  ];
  const attempts: StoredOrderAttempt[] = [];

  for (const { getStorage, key } of storageKeys) {
    try {
      const storage = getStorage();
      const raw = storage.getItem(key);
      if (!raw) continue;
      const attempt = parseStoredOrderAttempt(raw);
      if (attempt.kind === "unreadable") return attempt;
      attempts.push(attempt);
    } catch {
      return { kind: "unreadable" };
    }
  }

  const keys = new Set(attempts.map((attempt) => attempt.key));
  if (keys.size > 1) return { kind: "unreadable" };

  /** Bản chụp yêu cầu tạo đơn đã lưu. */
  const snapshot = attempts.find((attempt) => attempt.kind === "snapshot");
  if (snapshot?.kind === "snapshot") {
    /** Tiêu đề và mô tả trang. */
    const metadata = attempts.filter((attempt) => attempt !== snapshot);
    if (metadata.length === 0 || metadata.some((attempt) => (
      attempt.kind !== "header"
      || attempt.state !== "ready"
      || attempt.key !== snapshot.key
      || attempt.userFingerprint !== snapshot.userFingerprint
      || attempt.formFingerprint !== snapshot.formFingerprint
      || attempt.createdAt !== snapshot.createdAt
    ))) {
      return { kind: "unreadable", key: snapshot.key };
    }
    return snapshot;
  }

  const first = attempts[0];
  if (!first) return null;
  /** Dữ liệu đã lưu có mâu thuẫn nhau. */
  const inconsistent = attempts.some((attempt) => {
    if (attempt.kind !== first.kind || attempt.key !== first.key) return true;
    if (attempt.kind === "legacy" && first.kind === "legacy") {
      return attempt.fingerprint !== first.fingerprint;
    }
    if (attempt.kind === "header" && first.kind === "header") {
      return attempt.state !== first.state
        || attempt.userFingerprint !== first.userFingerprint
        || attempt.formFingerprint !== first.formFingerprint
        || attempt.createdAt !== first.createdAt;
    }
    return false;
  });
  return inconsistent ? { kind: "unreadable", key: first.key } : first;
}

/** Kiểm tra hai lần tạo đơn đã lưu có khớp nhau. */
function storedAttemptsMatch(
  left: StoredOrderAttemptHeader | StoredOrderAttemptSnapshot,
  right: StoredOrderAttempt,
): boolean {
  if (left.kind !== right.kind || left.key !== right.key) return false;
  if (left.kind === "header" && right.kind === "header") {
    return left.state === right.state
      && left.userFingerprint === right.userFingerprint
      && left.formFingerprint === right.formFingerprint
      && left.createdAt === right.createdAt;
  }
  if (left.kind === "snapshot" && right.kind === "snapshot") {
    return left.userFingerprint === right.userFingerprint
      && left.formFingerprint === right.formFingerprint
      && left.requestFingerprint === right.requestFingerprint
      && left.requestBody === right.requestBody
      && left.createdAt === right.createdAt;
  }
  return false;
}

/** Lưu phần đầu của lần tạo đơn. */
function persistOrderAttemptHeader(attempt: StoredOrderAttemptHeader): boolean {
  const value = JSON.stringify({
    version: 2,
    state: attempt.state,
    key: attempt.key,
    userFingerprint: attempt.userFingerprint,
    formFingerprint: attempt.formFingerprint,
    createdAt: attempt.createdAt,
  });
  try {
    window.sessionStorage.setItem(
      CREATE_ORDER_IDEMPOTENCY_SNAPSHOT_STORAGE_KEY,
      value,
    );
  } catch {
    return false;
  }

  try {
    window.localStorage.setItem(CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY, value);
    return true;
  } catch {
    return false;
  }
}

/** Lưu lần tạo đơn để gửi lại không bị trùng. */
function persistOrderAttempt(attempt: StoredOrderAttemptSnapshot): boolean {
  try {
    window.sessionStorage.setItem(
      CREATE_ORDER_IDEMPOTENCY_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        state: "ready",
        key: attempt.key,
        userFingerprint: attempt.userFingerprint,
        formFingerprint: attempt.formFingerprint,
        requestFingerprint: attempt.requestFingerprint,
        requestBody: attempt.requestBody,
        createdAt: attempt.createdAt,
      }),
    );
  } catch {
    return false;
  }

  try {
    window.localStorage.setItem(
      CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        state: "ready",
        key: attempt.key,
        userFingerprint: attempt.userFingerprint,
        formFingerprint: attempt.formFingerprint,
        createdAt: attempt.createdAt,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Xóa lần tạo đơn đã lưu. */
function clearStoredOrderAttempt(key: string): boolean {
  const storageKeys = [
    { getStorage: () => window.sessionStorage, key: CREATE_ORDER_IDEMPOTENCY_SNAPSHOT_STORAGE_KEY },
    { getStorage: () => window.sessionStorage, key: CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY },
    { getStorage: () => window.localStorage, key: CREATE_ORDER_IDEMPOTENCY_STORAGE_KEY },
  ];
  let cleared = true;

  for (const { getStorage, key: storageKey } of storageKeys) {
    try {
      const storage = getStorage();
      const current = storage.getItem(storageKey);
      if (!current) continue;
      const attempt = parseStoredOrderAttempt(current);
      if (attempt.kind === "unreadable" && attempt.key !== key) {
        cleared = false;
        continue;
      }
      if (attempt.key === key) {
        storage.removeItem(storageKey);
      } else {
        cleared = false;
      }
    } catch {
      cleared = false;
    }
  }
  return cleared;
}

/** Tạo dấu vân tay của yêu cầu tạo đơn. */
async function fingerprintOrderRequest(requestBody: string): Promise<string> {
  const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(requestBody));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Đổi biểu mẫu thành chuỗi ổn định để tạo dấu vân tay. */
function serializeOrderFormForFingerprint({
  form,
  senderSource,
  receiverSource,
  manualSender,
  manualReceiver,
  senderAddress,
  receiverAddress,
  receiverIsSender,
  shippingFeePayer,
  shippingPaymentMethod,
}: {
  form: FormState;
  senderSource: ContactSource;
  receiverSource: ContactSource;
  manualSender: ManualContactForm;
  manualReceiver: ManualContactForm;
  senderAddress: Address | null;
  receiverAddress: Address | null;
  receiverIsSender: boolean;
  shippingFeePayer: ShippingFeePayer;
  shippingPaymentMethod: ShippingPaymentMethod;
}): string {
  const { senderId, receiverId, ...orderFields } = form;
  return JSON.stringify({
    orderFields,
    sender: senderSource === "manual"
      ? { source: senderSource, input: manualSender }
      : { source: senderSource, contactId: senderId, addressId: senderAddress?.id ?? null },
    receiver: receiverSource === "manual"
      ? { source: receiverSource, input: manualReceiver }
      : { source: receiverSource, contactId: receiverId, addressId: receiverAddress?.id ?? null },
    receiverIsSender,
    shippingFeePayer,
    shippingPaymentMethod,
  });
}

const SERVICE_OPTIONS = [
  { value: "standard", label: "Tiêu chuẩn" },
  { value: "express", label: "Hỏa tốc" },
  { value: "same_day", label: "Trong ngày (chỉ nội tỉnh)" },
];

/** Đổi sang số. */
function numericValue(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Tạo dữ liệu nhập tay từ liên hệ có sẵn. */
function manualContactFromContact(contact: ContactWithDefaultAddress, address = contact.default_address): ManualContactForm {
  return {
    name: contact.name,
    phone: contact.phone,
    email: contact.email ?? "",
    addressLine: address?.address_line ?? "",
    ward: address?.ward ?? "",
    district: address?.district ?? "",
    province: address?.province ?? "",
    latitude: address?.latitude ?? null,
    longitude: address?.longitude ?? null,
    place_id: address?.place_id ?? null,
    formatted_address: address?.formatted_address ?? null,
    location_source: address?.location_source ?? null,
  };
}

/** Kiểm tra liên hệ nhập tay. */
function validateManualContact(contact: ManualContactForm, label: string): string | null {
  /** Các thông tin còn thiếu. */
  /** Các thông tin còn thiếu. */
  const missing = [
    !contact.name.trim() ? "họ tên" : null,
    !contact.phone.trim() ? "số điện thoại" : null,
    !contact.addressLine.trim() ? "địa chỉ cụ thể" : null,
    !contact.ward.trim() ? "xã/phường" : null,
    !contact.province.trim() ? "tỉnh/thành phố" : null,
  ].filter((field): field is string => Boolean(field));
  if (missing.length > 0) {
    return `Vui lòng nhập ${missing.join(", ")} của ${label} trước khi tạo đơn.`;
  }

  if (!/^0\d{9}$/.test(normalizePhone(contact.phone))) {
    return `Số điện thoại của ${label} phải gồm 10 chữ số và bắt đầu bằng 0.`;
  }

  return null;
}

/** Kiểm tra địa chỉ đủ để lập tuyến. */
function validateRoutingAddress(address: Address | null | undefined, label: string): string | null {
  const missing = [
    !address?.ward?.trim() ? "xã/phường" : null,
    !address?.province?.trim() ? "tỉnh/thành phố" : null,
  ].filter((field): field is string => Boolean(field));
  if (missing.length > 0) {
    return `Vui lòng bổ sung ${missing.join(", ")} cho địa chỉ ${label} để hệ thống phân tuyến qua kho.`;
  }
  return null;
}

/** Thẻ tóm tắt người gửi/nhận đã nhập trực tiếp; bấm nút để mở hộp thoại nhập/sửa. */
function ManualContactSummary({ roleLabel, value, onEdit }: { roleLabel: string; value: ManualContactForm; onEdit: () => void }): React.JSX.Element {
  const filled = validateManualContact(value, roleLabel) === null;
  const addressText = [value.addressLine, value.ward, value.district, value.province].filter((part) => part.trim()).join(", ");
  return (
    <div className="space-y-3 rounded-md border border-dt-yellow/25 bg-dt-yellow/5 p-3">
      {filled ? (
        <div className="text-[12px]">
          <p className="text-[13px] font-medium">{value.name} · {value.phone}</p>
          {value.email ? <p className="text-dt-muted">{value.email}</p> : null}
          <p className="mt-1 leading-5 text-dt-muted">{addressText}</p>
          {value.latitude !== null && value.longitude !== null ? <p className="mt-1 text-[10px] text-dt-green">Đã ghim vị trí trên bản đồ</p> : null}
        </div>
      ) : (
        <p className="text-[12px] text-dt-muted">Chưa nhập thông tin {roleLabel}.</p>
      )}
      <button type="button" onClick={onEdit} className="inline-flex items-center rounded-dt border border-dt-yellow px-3 py-1.5 text-[12px] font-medium text-dt-yellow hover:bg-dt-yellow/10">
        {filled ? "Sửa thông tin" : `Nhập thông tin ${roleLabel}`}
      </button>
    </div>
  );
}

interface ManualContactFieldsProps {
  roleLabel: string;
  addressLabel: string;
  value: ManualContactForm;
  onChange: (field: keyof ManualContactForm, value: string) => void;
  onMapChange: (value: AddressMapValue) => void;
}

/** Các ô nhập liên hệ bằng tay. */
function ManualContactFields({
  roleLabel,
  addressLabel,
  value,
  onChange,
  onMapChange,
}: ManualContactFieldsProps): React.JSX.Element {
  /** Cập nhật một trường địa chỉ. */
  function updateAddressField(field: "addressLine" | "province" | "district" | "ward", nextValue: string): void {
    onChange(field, nextValue);
    onMapChange(EMPTY_ADDRESS_PIN);
  }

  return (
    <div className="space-y-3 rounded-md border border-dt-yellow/25 bg-dt-yellow/5 p-3">
      <p className="text-[11px] font-medium text-dt-yellow">Nhập thông tin {roleLabel.toLowerCase()}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Họ tên"
          required
          value={value.name}
          onChange={(event) => onChange("name", event.target.value)}
        />
        <TextField
          label="Số điện thoại"
          required
          inputMode="tel"
          value={value.phone}
          onChange={(event) => onChange("phone", event.target.value)}
        />
      </div>
      {roleLabel === "người nhận" ? <TextField label="Email người nhận" type="email" value={value.email} onChange={(event) => onChange("email", event.target.value)} hint="Nhập email để người nhận xác thực và đánh giá hoặc phản ánh sau giao hàng." /> : null}
      <TextField
        label={addressLabel}
        required
        placeholder="Số nhà, tên đường"
        value={value.addressLine}
        onChange={(event) => updateAddressField("addressLine", event.target.value)}
      />
      <AddressLocationFields
        value={{ province: value.province, district: value.district, ward: value.ward }}
        onChange={(location) => {
          updateAddressField("province", location.province);
          updateAddressField("district", location.district);
          updateAddressField("ward", location.ward);
        }}
      />
      <AddressMapPicker value={value} onChange={onMapChange} address={{ line: value.addressLine, ward: value.ward, district: value.district, province: value.province }} />
      <p className="text-[10px] leading-4 text-dt-muted">Thông tin nhập trực tiếp sẽ được lưu vào sổ địa chỉ để dùng lại cho các đơn sau.</p>
    </div>
  );
}

/** Tạo liên hệ từ dữ liệu nhập tay nếu chưa có. */
async function ensureManualContact({
  input,
  type,
  contacts,
  cache,
}: {
  input: ManualContactForm;
  type: ContactType;
  contacts: ContactWithDefaultAddress[];
  cache: Map<string, ContactWithDefaultAddress>;
}): Promise<ContactWithDefaultAddress> {
  const normalizedPhone = normalizePhone(input.phone);
  let contact = cache.get(normalizedPhone) ?? contacts.find((item) => normalizePhone(item.phone) === normalizedPhone);

  if (!contact) {
    contact = await apiFetch<ContactWithDefaultAddress>("/api/contacts", {
      method: "POST",
      body: JSON.stringify({
        type,
        name: input.name.trim(),
        phone: normalizedPhone,
        email: input.email.trim().toLowerCase() || null,
      }),
    });
  } else {
    const changes: { name?: string; type?: ContactType; email?: string } = {};
    if (contact.name !== input.name.trim()) changes.name = input.name.trim();
    if (type === ContactType.SENDER && !canBeSender(contact.type)) changes.type = ContactType.BOTH;
    if (type === ContactType.RECEIVER && !canBeReceiver(contact.type)) changes.type = ContactType.BOTH;
    if (input.email.trim() && contact.email !== input.email.trim().toLowerCase()) changes.email = input.email.trim().toLowerCase();

    if (Object.keys(changes).length > 0) {
      contact = await apiFetch<ContactWithDefaultAddress>(`/api/contacts/${encodeURIComponent(contact.id)}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
    }
  }

  const address = await apiFetch<Address>(`/api/contacts/${encodeURIComponent(contact.id)}/addresses`, {
    method: "POST",
    body: JSON.stringify({
      recipient_name: input.name.trim(),
      phone: normalizedPhone,
      address_line: input.addressLine.trim(),
      ward: input.ward.trim() || undefined,
      district: input.district.trim() || undefined,
      province: input.province.trim() || undefined,
      latitude: input.latitude,
      longitude: input.longitude,
      place_id: input.place_id,
      formatted_address: input.formatted_address,
      location_source: input.location_source,
      is_default: true,
    }),
  });

  const resolved = { ...contact, default_address_id: address.id, default_address: address };
  cache.set(normalizedPhone, resolved);
  return resolved;
}

/** Biểu mẫu tạo đơn. */
export function NewOrderPage(): React.JSX.Element {
  const router = useRouter();
  const { session } = useAuthSession();
  const currentUserId = session.user && session.token === getToken()
    ? session.user.id
    : null;
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [receiverIsSender, setReceiverIsSender] = useState(false);
  const [shippingFeePayer, setShippingFeePayer] = useState<ShippingFeePayer>("sender");
  const [shippingPaymentMethod, setShippingPaymentMethod] = useState<ShippingPaymentMethod>("cash");
  const paymentAvailability = usePaymentAvailability();
  const [prepayOrderId, setPrepayOrderId] = useState<string | null>(null);
  const [senderSource, setSenderSource] = useState<ContactSource>("addressBook");
  const [receiverSource, setReceiverSource] = useState<ContactSource>("addressBook");
  const [manualSender, setManualSender] = useState<ManualContactForm>(EMPTY_MANUAL_CONTACT);
  const [manualReceiver, setManualReceiver] = useState<ManualContactForm>(EMPTY_MANUAL_CONTACT);
  const [senderAddress, setSenderAddress] = useState<Address | null>(null);
  const [receiverAddress, setReceiverAddress] = useState<Address | null>(null);
  const [contacts, setContacts] = useState<ContactWithDefaultAddress[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [attemptResolution, setAttemptResolution] = useState<AttemptResolutionPrompt | null>(null);
  const submitLockRef = useRef(false);
  const idempotencyAttemptRef = useRef<StoredOrderAttemptHeader | StoredOrderAttemptSnapshot | null>(null);

  useEffect(() => {
    let mounted = true;

    /** Tải danh sách liên hệ. */
    async function loadContacts(): Promise<void> {
      try {
        const page = await apiFetch<Paginated<ContactWithDefaultAddress>>("/api/contacts?pageSize=100");
        if (!mounted) return;
        setContacts(page.items);
        /** Người gửi đầu tiên để chọn sẵn. */
        const firstSender = page.items.find((contact) => canBeSender(contact.type));
        /** Người nhận đầu tiên để chọn sẵn. */
        const firstReceiver = page.items.find((contact) => canBeReceiver(contact.type));
        setForm((current) => ({
          ...current,
          senderId: current.senderId || firstSender?.id || "",
          receiverId: current.receiverId || firstReceiver?.id || "",
        }));
        setSenderSource((current) => current === "manual" || firstSender ? current : "manual");
        setReceiverSource((current) => current === "manual" || firstReceiver ? current : "manual");
      } catch (caught) {
        if (mounted) setFormError(caught instanceof Error ? caught.message : "Không tải được sổ địa chỉ");
      } finally {
        if (mounted) setLoadingContacts(false);
      }
    }

    void loadContacts();
    return () => {
      mounted = false;
    };
  }, []);

  /** Liên hệ người gửi. */
  const senderContacts = useMemo(() => contacts.filter((contact) => canBeSender(contact.type)), [contacts]);
  /** Liên hệ người nhận. */
  const receiverContacts = useMemo(() => contacts.filter((contact) => canBeReceiver(contact.type)), [contacts]);
  /** Người gửi đang chọn. */
  const selectedSender = contacts.find((contact) => contact.id === form.senderId);
  /** Người nhận đang chọn. */
  const selectedReceiver = contacts.find((contact) => contact.id === form.receiverId);
  const weight = numericValue(form.weight);
  const pickupProvince = senderSource === "manual" ? manualSender.province : senderAddress?.province ?? selectedSender?.default_address?.province;
  const deliveryProvince = receiverSource === "manual" ? manualReceiver.province : receiverAddress?.province ?? selectedReceiver?.default_address?.province;
  const pickupWard = senderSource === "manual" ? manualSender.ward : senderAddress?.ward ?? selectedSender?.default_address?.ward;
  const deliveryWard = receiverSource === "manual" ? manualReceiver.ward : receiverAddress?.ward ?? selectedReceiver?.default_address?.ward;
  const needsDimensions = dimensionsRequired(form.itemType);
  const dimensionsComplete = numericValue(form.length) > 0 && numericValue(form.width) > 0 && numericValue(form.height) > 0;
  const feeInputsReady = weight > 0 && (!needsDimensions || dimensionsComplete);
  const { quote } = useShippingQuote({
    service: form.serviceType as "standard" | "express" | "same_day",
    // Chưa đủ khối lượng/kích thước thì chưa báo cước, tránh hiện cước cơ bản gây hiểu nhầm.
    pickupProvince: feeInputsReady ? pickupProvince : null,
    deliveryProvince,
    pickupWard,
    deliveryWard,
    items: [{ weight, length: numericValue(form.length) || undefined, width: numericValue(form.width) || undefined, height: numericValue(form.height) || undefined, quantity: numericValue(form.quantity) || 1 }],
  });
  const estimatedFee = quote?.fee ?? null;

  const [manualDialog, setManualDialog] = useState<{ role: "sender" | "receiver"; draft: ManualContactForm; error: string | null; viaToggle: boolean } | null>(null);

  /** Mở hộp thoại nhập tay. */
  function openManualDialog(role: "sender" | "receiver", draft: ManualContactForm, viaToggle = false): void {
    setManualDialog({ role, draft, error: null, viaToggle });
  }

  /** Nút "Nhập trực tiếp" / "Chọn từ sổ địa chỉ": vào chế độ nhập trực tiếp thì mở hộp thoại nhập. */
  function toggleManual(role: "sender" | "receiver"): void {
    const source = role === "sender" ? senderSource : receiverSource;
    if (source === "manual") {
      (role === "sender" ? setSenderSource : setReceiverSource)("addressBook");
      return;
    }
    const contact = role === "sender" ? selectedSender : selectedReceiver;
    const address = role === "sender" ? senderAddress : receiverAddress;
    const base = contact ? manualContactFromContact(contact, address) : (role === "sender" ? manualSender : manualReceiver);
    (role === "sender" ? setManualSender : setManualReceiver)(base);
    (role === "sender" ? setSenderSource : setReceiverSource)("manual");
    openManualDialog(role, base, true);
  }

  /** Lưu liên hệ nhập tay. */
  function saveManualDialog(): void {
    if (!manualDialog) return;
    const label = manualDialog.role === "sender" ? "người gửi" : "người nhận";
    const error = validateManualContact(manualDialog.draft, label);
    if (error) {
      setManualDialog({ ...manualDialog, error });
      return;
    }
    (manualDialog.role === "sender" ? setManualSender : setManualReceiver)(manualDialog.draft);
    setManualDialog(null);
  }

  /** Hủy hộp thoại nhập tay. */
  function cancelManualDialog(): void {
    if (!manualDialog) return;
    const { role, viaToggle } = manualDialog;
    const current = role === "sender" ? manualSender : manualReceiver;
    const label = role === "sender" ? "người gửi" : "người nhận";
    // Vừa bấm "Nhập trực tiếp" rồi hủy, hoặc chưa có thông tin hợp lệ mà vẫn còn sổ địa chỉ: quay lại chọn từ sổ địa chỉ.
    const hasAddressBook = (role === "sender" ? senderContacts : receiverContacts).length > 0;
    if (hasAddressBook && (viaToggle || validateManualContact(current, label) !== null)) (role === "sender" ? setSenderSource : setReceiverSource)("addressBook");
    setManualDialog(null);
  }

  /** Cập nhật một giá trị trên biểu mẫu. */
  function update(field: keyof FormState, value: string): void {
    setForm((current) => ({ ...current, [field]: value }));
    if (formError) setFormError(null);
  }

  /** Xử lý lần tạo đơn còn dang dở. */
  async function confirmAttemptResolution(): Promise<void> {
    if (!attemptResolution || attemptResolution.canConfirm === false) return;
    const attemptKey = attemptResolution.key;
    if (!attemptKey || !currentUserId) {
      setFormError("Không thể xác minh tài khoản hoặc khóa của attempt. Hãy nhờ quản trị viên kiểm tra trước khi tiếp tục.");
      return;
    }
    const userFingerprint = await fingerprintOrderRequest(currentUserId);
    const storedAttempt = idempotencyAttemptRef.current ?? readStoredOrderAttempt();
    if (!storedAttempt || storedAttempt.kind === "unreadable") {
      setAttemptResolution({
        key: attemptKey,
        canConfirm: false,
        message: "Trạng thái attempt đã thay đổi hoặc metadata không nhất quán. Hãy tải lại trang và nhờ quản trị viên xác minh trước khi tiếp tục.",
      });
      return;
    }
    if (
      (storedAttempt.kind === "header" || storedAttempt.kind === "snapshot")
      && storedAttempt.userFingerprint !== userFingerprint
    ) {
      setAttemptResolution({
        key: storedAttempt.key,
        canConfirm: false,
        message: "Yêu cầu chưa xác định thuộc tài khoản khác. Hãy đăng nhập bằng tài khoản đã tạo yêu cầu đó; tài khoản hiện tại không thể retry hoặc xóa attempt này.",
      });
      return;
    }
    if (storedAttempt.key !== attemptKey) {
      setFormError("Trạng thái attempt đã thay đổi. Hãy tải lại trang và xác minh trước khi tiếp tục.");
      return;
    }
    if (!clearStoredOrderAttempt(attemptKey)) {
      setFormError("Không thể dọn trạng thái yêu cầu đã lưu. Chưa bắt đầu yêu cầu mới; hãy cho phép sessionStorage/localStorage rồi thử lại.");
      return;
    }
    if (
      idempotencyAttemptRef.current?.key === attemptKey
    ) {
      idempotencyAttemptRef.current = null;
    }
    setAttemptResolution(null);
    setFormError("Đã xác nhận kiểm tra yêu cầu trước. Nhấn Tạo đơn hàng để bắt đầu yêu cầu mới.");
  }

  /** Xử lý khi gửi biểu mẫu. */
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setFormError(null);

    let orderCreated = false;
    /** Gửi yêu cầu tạo đơn đã chuẩn bị, dùng khóa chống tạo trùng. */
    const sendPreparedAttempt = async (attempt: StoredOrderAttemptSnapshot): Promise<void> => {
      idempotencyAttemptRef.current = attempt;
      const created = await apiFetch<{ id: string }>("/api/orders", {
        method: "POST",
        headers: { "Idempotency-Key": attempt.key },
        body: attempt.requestBody,
      });
      orderCreated = true;
      idempotencyAttemptRef.current = null;
      if (!clearStoredOrderAttempt(attempt.key)) {
        console.warn("Order creation succeeded, but its idempotency snapshot could not be fully cleared.");
      }
      setAttemptResolution(null);
      // Đơn trả trước: hiện mã QR ngay, đóng hộp thoại mới sang trang chi tiết.
      const sent = JSON.parse(attempt.requestBody) as { shipping_fee_payer?: string; shipping_payment_method?: string };
      if (requiresPrepayment(sent.shipping_fee_payer, sent.shipping_payment_method)) setPrepayOrderId(created.id);
      else router.push(`/orders/${created.id}`);
    };

    try {
      if (!currentUserId) {
        setFormError("Chưa xác định được tài khoản hiện tại. Vui lòng chờ xác minh phiên đăng nhập trước khi tạo đơn.");
        return;
      }
      const userFingerprint = await fingerprintOrderRequest(currentUserId);
      const formFingerprint = await fingerprintOrderRequest(serializeOrderFormForFingerprint({
        form,
        senderSource,
        receiverSource,
        manualSender,
        manualReceiver,
        senderAddress,
        receiverAddress,
        receiverIsSender,
        shippingFeePayer,
        shippingPaymentMethod,
      }));
      const diskAttempt = readStoredOrderAttempt();
      const memoryAttempt = idempotencyAttemptRef.current;
      const storedAttempt: StoredOrderAttempt | null = memoryAttempt
        ? diskAttempt && storedAttemptsMatch(memoryAttempt, diskAttempt)
          ? diskAttempt
          : { kind: "unreadable", key: memoryAttempt.key }
        : diskAttempt;
      if (storedAttempt) {
        if (
          (storedAttempt.kind === "snapshot" || storedAttempt.kind === "header")
          && storedAttempt.userFingerprint !== userFingerprint
        ) {
          setAttemptResolution({
            key: storedAttempt.key,
            canConfirm: false,
            message: "Yêu cầu chưa xác định thuộc tài khoản khác. Hãy đăng nhập bằng tài khoản đã tạo yêu cầu đó; tài khoản hiện tại không thể retry hoặc xóa attempt này.",
          });
          return;
        }

        if (
          storedAttempt.kind === "snapshot"
          && !storedAttempt.expired
          && Date.now() - storedAttempt.createdAt <= ORDER_ATTEMPT_TTL_MS
          && storedAttempt.formFingerprint === formFingerprint
        ) {
          const actualRequestFingerprint = await fingerprintOrderRequest(storedAttempt.requestBody);
          if (actualRequestFingerprint !== storedAttempt.requestFingerprint) {
            setAttemptResolution({
              key: storedAttempt.key,
              message: "Snapshot yêu cầu đã lưu không khớp dữ liệu kiểm tra. Hãy xác minh kết quả đơn hàng trước khi bắt đầu yêu cầu mới.",
            });
            return;
          }
          if (!persistOrderAttempt(storedAttempt)) {
            idempotencyAttemptRef.current = storedAttempt;
            setFormError("Không thể lưu snapshot vào sessionStorage nên chưa gửi POST /api/orders. Hãy giữ trang này mở và thử lại cùng nội dung.");
            return;
          }
          setAttemptResolution(null);
          await sendPreparedAttempt(storedAttempt);
          return;
        }

        const message = storedAttempt.kind === "legacy"
          ? "Yêu cầu trước chỉ còn Idempotency-Key và fingerprint, không có payload để retry an toàn. Hãy kiểm tra danh sách đơn hoặc nhờ quản trị viên xác minh trước khi bắt đầu yêu cầu mới."
          : storedAttempt.kind === "header" && storedAttempt.state === "preparing"
          ? "Lần chuẩn bị trước chưa gửi POST /api/orders, nhưng có thể đã lưu contact/địa chỉ. Hãy kiểm tra dữ liệu liên hệ trước khi xác nhận chuẩn bị lại."
          : storedAttempt.kind === "header"
          ? "Snapshot chỉ còn metadata; không thể retry an toàn. Hãy kiểm tra kết quả yêu cầu trước khi xác nhận bắt đầu yêu cầu mới."
          : storedAttempt.kind === "unreadable"
          ? "Không đọc được trạng thái yêu cầu tạo đơn đã lưu. Hãy kiểm tra kết quả yêu cầu trước trước khi bắt đầu yêu cầu mới."
          : storedAttempt.expired
          ? "Snapshot yêu cầu đã hết hạn. Hãy kiểm tra kết quả yêu cầu trước trước khi bắt đầu yêu cầu mới."
          : "Nội dung form đã thay đổi so với yêu cầu chưa xác định. Hãy kiểm tra kết quả yêu cầu trước trước khi bắt đầu yêu cầu mới.";
        const attemptKey = storedAttempt.key;
        setAttemptResolution({
          ...(attemptKey ? { key: attemptKey } : {}),
          ...(storedAttempt.kind === "unreadable" ? { canConfirm: false } : {}),
          message,
        });
        return;
      }

      const quantity = numericValue(form.quantity);
      const codAmount = numericValue(form.codAmount);
      const declaredValue = numericValue(form.declaredValue);
      /** Số có quá 2 chữ số thập phân. */
      const hasMoreThanTwoDecimals = (value: number): boolean =>
        Math.abs(value * 100 - Math.round(value * 100)) >= 0.000001;

      if (senderSource === "addressBook" && !selectedSender) {
        setFormError("Vui lòng chọn người gửi trong sổ địa chỉ hoặc chuyển sang nhập trực tiếp.");
        return;
      }
      if (receiverSource === "addressBook" && !selectedReceiver) {
        setFormError("Vui lòng chọn người nhận trong sổ địa chỉ hoặc chuyển sang nhập trực tiếp.");
        return;
      }
      const senderManualError = senderSource === "manual" ? validateManualContact(manualSender, "người gửi") : null;
      if (senderManualError) {
        setFormError(senderManualError);
        return;
      }
      const receiverManualError = receiverSource === "manual" ? validateManualContact(manualReceiver, "người nhận") : null;
      if (receiverManualError) {
        setFormError(receiverManualError);
        return;
      }
      if (senderSource === "addressBook" && !senderAddress) {
        setFormError("Vui lòng chọn một địa chỉ lấy hàng trong sổ địa chỉ.");
        return;
      }
      if (receiverSource === "addressBook" && !receiverAddress) {
        setFormError("Vui lòng chọn một địa chỉ giao hàng trong sổ địa chỉ.");
        return;
      }
      if (!form.itemName.trim() || form.itemName.trim().length > 200) {
        setFormError("Tên hàng hóa phải có từ 1 đến 200 ký tự.");
        return;
      }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
        setFormError("Số lượng phải là số nguyên từ 1 đến 10.000.");
        return;
      }
      if (!(weight > 0)) {
        setFormError(WEIGHT_REQUIRED_MESSAGE);
        return;
      }
      if (needsDimensions && !dimensionsComplete) {
        setFormError(DIMENSIONS_REQUIRED_MESSAGE);
        return;
      }
      if (
        (form.weight.trim() && (weight <= 0 || weight > 10000 || hasMoreThanTwoDecimals(weight)))
        || codAmount < 0
        || codAmount > 999999999999.99
        || hasMoreThanTwoDecimals(codAmount)
        || declaredValue < 0
        || declaredValue > 999999999999.99
        || hasMoreThanTwoDecimals(declaredValue)
      ) {
        setFormError("Khối lượng, giá trị khai báo và COD phải nằm trong giới hạn cho phép, tối đa hai chữ số thập phân.");
        return;
      }
      const dimensions = [form.length, form.width, form.height];
      if (dimensions.some((value) => value.trim() && (numericValue(value) <= 0 || numericValue(value) > 1000 || hasMoreThanTwoDecimals(numericValue(value))))) {
        setFormError("Mỗi chiều kích thước phải lớn hơn 0, không vượt quá 1.000 cm và có tối đa hai chữ số thập phân.");
        return;
      }
      if (form.itemNote.trim().length > 1000 || form.note.trim().length > 1000) {
        setFormError("Ghi chú không được vượt quá 1.000 ký tự.");
        return;
      }

      const preparation: StoredOrderAttemptHeader = {
        kind: "header",
        state: "preparing",
        key: window.crypto.randomUUID(),
        userFingerprint,
        formFingerprint,
        createdAt: Date.now(),
      };
      if (!persistOrderAttemptHeader(preparation)) {
        setFormError("Không thể lưu trạng thái yêu cầu trong sessionStorage và localStorage. Chưa chuẩn bị contact/địa chỉ hoặc gửi đơn; hãy cho phép lưu trạng thái rồi thử lại.");
        return;
      }
      idempotencyAttemptRef.current = preparation;

      const manualContactCache = new Map<string, ContactWithDefaultAddress>();
      const sender = senderSource === "manual"
        ? await ensureManualContact({ input: manualSender, type: ContactType.SENDER, contacts, cache: manualContactCache })
        : selectedSender;
      const receiver = receiverSource === "manual"
        ? await ensureManualContact({ input: manualReceiver, type: ContactType.RECEIVER, contacts, cache: manualContactCache })
        : selectedReceiver;

      if (!sender || !receiver) {
        setAttemptResolution({
          key: preparation.key,
          message: "Không xác định được contact sau bước chuẩn bị. Hãy kiểm tra danh bạ trước khi xác nhận chuẩn bị lại.",
        });
        setFormError("Không xác định được thông tin người gửi hoặc người nhận.");
        return;
      }
      const pickupAddress = senderSource === "manual" ? sender.default_address : senderAddress;
      const deliveryAddress = receiverSource === "manual" ? receiver.default_address : receiverAddress;
      if (!pickupAddress || !deliveryAddress) {
        setAttemptResolution({
          key: preparation.key,
          message: "Bước chuẩn bị địa chỉ chưa hoàn tất và chưa gửi POST /api/orders. Hãy kiểm tra contact/địa chỉ trước khi xác nhận chuẩn bị lại.",
        });
        setFormError("Người gửi và người nhận phải có địa chỉ được chọn trước khi tạo đơn.");
        return;
      }
      const pickupAddressError = validateRoutingAddress(pickupAddress, "lấy hàng");
      if (pickupAddressError) {
        setAttemptResolution({
          key: preparation.key,
          message: "Địa chỉ lấy hàng chưa hợp lệ và chưa gửi POST /api/orders. Hãy kiểm tra contact/địa chỉ trước khi xác nhận chuẩn bị lại.",
        });
        setFormError(pickupAddressError);
        return;
      }
      const deliveryAddressError = validateRoutingAddress(deliveryAddress, "giao hàng");
      if (deliveryAddressError) {
        setAttemptResolution({
          key: preparation.key,
          message: "Địa chỉ giao hàng chưa hợp lệ và chưa gửi POST /api/orders. Hãy kiểm tra contact/địa chỉ trước khi xác nhận chuẩn bị lại.",
        });
        setFormError(deliveryAddressError);
        return;
      }

      const requestBody = JSON.stringify({
        sender_id: sender.id,
        receiver_id: receiver.id,
        ...(receiverIsSender ? { receiver_is_sender: true } : {}),
        pickup_address_id: pickupAddress.id,
        delivery_address_id: deliveryAddress.id,
        service_type: form.serviceType,
        cod_amount: codAmount,
        shipping_fee_payer: shippingFeePayer,
        shipping_payment_method: shippingPaymentMethod,
        note: form.note.trim() || undefined,
        items: [{
          item_name: form.itemName.trim(),
          item_type: form.itemType.trim() || undefined,
          quantity,
          weight: form.weight.trim() ? weight : undefined,
          length: numericValue(form.length) > 0 ? numericValue(form.length) : undefined,
          width: numericValue(form.width) > 0 ? numericValue(form.width) : undefined,
          height: numericValue(form.height) > 0 ? numericValue(form.height) : undefined,
          declared_value: form.declaredValue.trim() ? declaredValue : undefined,
          note: form.itemNote.trim() || undefined,
        }],
      });
      const attempt: StoredOrderAttemptSnapshot = {
        kind: "snapshot",
        key: preparation.key,
        userFingerprint,
        formFingerprint,
        requestFingerprint: await fingerprintOrderRequest(requestBody),
        requestBody,
        createdAt: preparation.createdAt,
        expired: false,
      };
      idempotencyAttemptRef.current = attempt;
      if (!persistOrderAttempt(attempt)) {
        setFormError("Không thể lưu snapshot yêu cầu trong sessionStorage nên chưa gửi POST /api/orders. Hãy giữ trang này mở và thử lại cùng nội dung.");
        return;
      }
      setAttemptResolution(null);
      await sendPreparedAttempt(attempt);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Không tạo được đơn hàng";
      const attempt = idempotencyAttemptRef.current;
      if (attempt?.kind === "header" && attempt.state === "preparing") {
        setAttemptResolution({
          key: attempt.key,
          message: "Bước chuẩn bị contact/địa chỉ chưa hoàn tất; POST /api/orders chưa được gửi. Hãy kiểm tra danh bạ trước khi xác nhận chuẩn bị lại.",
        });
      } else if (attempt?.kind === "snapshot") {
        setAttemptResolution({
          key: attempt.key,
          message: "Attempt vẫn được giữ nguyên sau lỗi API. Hãy retry bằng cùng nội dung hoặc kiểm tra kết quả yêu cầu trước khi xác nhận bắt đầu yêu cầu mới.",
        });
      }
      const persisted = attempt ? readStoredOrderAttempt()?.key === attempt.key : true;
      if (attempt?.kind === "header" && attempt.state === "preparing") {
        setFormError(message);
      } else {
        setFormError(attempt && !persisted
          ? `${message} Kết quả chưa xác định; snapshot chỉ còn trong trang hiện tại. Hãy giữ trang này mở và thử lại cùng nội dung.`
          : message);
      }
    } finally {
      if (!orderCreated) {
        submitLockRef.current = false;
        setSubmitting(false);
      }
    }
  }

  return (
    <>
      <PageHeader
        heading="Tạo đơn hàng"
        subtitle="Chọn liên hệ trong sổ địa chỉ hoặc nhập trực tiếp thông tin để tạo đơn gửi."
        action={<Link href="/customer" className={buttonClassName("secondary")}><ArrowLeft size={14} /> Về tổng quan</Link>}
      />

      {contacts.length === 0 && !loadingContacts ? (
        <Card className="border-dt-yellow/30 bg-dt-yellow/5">
          <div className="flex items-start gap-3">
            <MapPin className="mt-0.5 shrink-0 text-dt-yellow" size={18} />
            <div>
              <p className="text-[13px] font-medium">Sổ địa chỉ chưa có liên hệ</p>
              <p className="mt-1 text-[12px] leading-5 text-dt-muted">Bạn vẫn có thể nhập trực tiếp người gửi và người nhận ở bên dưới, hoặc thêm liên hệ để dùng lại.</p>
              <Link href="/contacts/new" className={`${buttonClassName()} mt-3 w-fit`}><Plus size={14} /> Thêm liên hệ</Link>
            </div>
          </div>
        </Card>
      ) : null}

      <form onSubmit={handleSubmit} className="grid max-w-[1100px] gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(300px,0.75fr)]">
        <div className="space-y-4">
          <Card>
            <CardLabel>Thông tin giao nhận</CardLabel>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-dt-muted">Người gửi *</span>
                  <button
                    type="button"
                    onClick={() => toggleManual("sender")}
                    className="text-[11px] text-dt-yellow hover:underline"
                    aria-pressed={senderSource === "manual"}
                  >
                    {senderSource === "addressBook" ? "Nhập trực tiếp" : "Chọn từ sổ địa chỉ"}
                  </button>
                </div>
                {senderSource === "addressBook" ? (
                  <>
                    <SelectField
                      label="Liên hệ trong sổ địa chỉ"
                      required
                      value={form.senderId}
                      disabled={loadingContacts || senderContacts.length === 0}
                      onChange={(event) => {
                        setSenderAddress(null);
                        update("senderId", event.target.value);
                      }}
                      hint="Liên hệ phải có vai trò Người gửi hoặc Cả hai"
                    >
                      <option value="" className="bg-dt-panel2">Chọn người gửi</option>
                      {senderContacts.map((contact) => (
                        <option key={contact.id} value={contact.id} className="bg-dt-panel2">
                          {contact.name} · {contact.phone}{contact.default_address ? "" : " (chưa có địa chỉ)"}
                        </option>
                      ))}
                    </SelectField>
                    {selectedSender ? (
                      <ContactAddressSelector
                        key={selectedSender.id}
                        contactId={selectedSender.id}
                        roleLabel="lấy hàng"
                        onSelect={setSenderAddress}
                      />
                    ) : null}
                  </>
                ) : (
                  <ManualContactSummary roleLabel="người gửi" value={manualSender} onEdit={() => openManualDialog("sender", manualSender)} />
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-dt-muted">Người nhận *</span>
                  <button
                    type="button"
                    onClick={() => toggleManual("receiver")}
                    className="text-[11px] text-dt-yellow hover:underline"
                    aria-pressed={receiverSource === "manual"}
                  >
                    {receiverSource === "addressBook" ? "Nhập trực tiếp" : "Chọn từ sổ địa chỉ"}
                  </button>
                </div>
                {receiverSource === "addressBook" ? (
                  <>
                    <SelectField
                      label="Liên hệ trong sổ địa chỉ"
                      required
                      value={form.receiverId}
                      disabled={loadingContacts || receiverContacts.length === 0}
                      onChange={(event) => {
                        setReceiverAddress(null);
                        update("receiverId", event.target.value);
                      }}
                      hint="Liên hệ phải có vai trò Người nhận hoặc Cả hai"
                    >
                      <option value="" className="bg-dt-panel2">Chọn người nhận</option>
                      {receiverContacts.map((contact) => (
                        <option key={contact.id} value={contact.id} className="bg-dt-panel2">
                          {contact.name} · {contact.phone}{contact.default_address ? "" : " (chưa có địa chỉ)"}
                        </option>
                      ))}
                    </SelectField>
                    {selectedReceiver ? (
                      <ContactAddressSelector
                        key={selectedReceiver.id}
                        contactId={selectedReceiver.id}
                        roleLabel="giao hàng"
                        onSelect={setReceiverAddress}
                      />
                    ) : null}
                  </>
                ) : (
                  <ManualContactSummary roleLabel="người nhận" value={manualReceiver} onEdit={() => openManualDialog("receiver", manualReceiver)} />
                )}
              </div>
            </div>

            {manualDialog ? (
              <Modal
                title={manualDialog.role === "sender" ? "Nhập thông tin người gửi" : "Nhập thông tin người nhận"}
                description={manualDialog.role === "sender" ? "Điền người gửi và địa chỉ lấy hàng, có thể ghim vị trí trên bản đồ." : "Điền người nhận và địa chỉ giao hàng, có thể ghim vị trí trên bản đồ."}
                onClose={cancelManualDialog}
                footer={(
                  <>
                    <Button variant="secondary" onClick={cancelManualDialog}>Hủy</Button>
                    <Button onClick={saveManualDialog}>Xong</Button>
                  </>
                )}
              >
                <ManualContactFields
                  roleLabel={manualDialog.role === "sender" ? "người gửi" : "người nhận"}
                  addressLabel={manualDialog.role === "sender" ? "Địa chỉ lấy hàng" : "Địa chỉ giao hàng"}
                  value={manualDialog.draft}
                  onChange={(field, value) => setManualDialog((current) => current ? { ...current, error: null, draft: { ...current.draft, [field]: value } } : current)}
                  onMapChange={(location) => setManualDialog((current) => current ? { ...current, draft: { ...current.draft, ...location } } : current)}
                />
                {manualDialog.error ? <p role="alert" className="mt-3 rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{manualDialog.error}</p> : null}
              </Modal>
            ) : null}

            <label className="mt-4 flex items-start gap-2 text-[12px] text-dt-muted">
              <input
                type="checkbox"
                checked={receiverIsSender}
                onChange={(event) => setReceiverIsSender(event.target.checked)}
                className="mt-0.5 accent-dt-yellow"
              />
              <span>Người nhận là tôi. Đơn sẽ xuất hiện trong cả danh sách đơn tôi gửi và đơn tôi nhận.</span>
            </label>
            <p className="text-[11px] text-dt-muted">Đơn hàng sẽ dùng đúng địa chỉ lấy và giao bạn đã chọn; việc chọn địa chỉ khác không làm thay đổi địa chỉ mặc định trong sổ.</p>
          </Card>

          <Card>
            <CardLabel>Hàng hóa</CardLabel>
            <div className="grid gap-4 md:grid-cols-2">
              <TextField label="Tên hàng hóa" required value={form.itemName} maxLength={200} placeholder="Ví dụ: Hồ sơ hợp đồng" onChange={(event) => update("itemName", event.target.value)} />
              <ItemTypeField value={form.itemType} onChange={(next) => update("itemType", next)} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField label="Số lượng" type="number" min="1" max="10000" step="1" required value={form.quantity} onChange={(event) => update("quantity", event.target.value)} />
              <TextField label="Khối lượng (kg)" type="number" min="0.01" max="10000" step="0.01" required value={form.weight} placeholder="Ví dụ: 1.5" onChange={(event) => update("weight", event.target.value)} />
              <TextField label="Giá trị khai báo" type="number" min="0" max="999999999999.99" step="0.01" value={form.declaredValue} placeholder="Không bắt buộc" onChange={(event) => update("declaredValue", event.target.value)} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField label="Chiều dài (cm)" type="number" min="0.1" max="1000" step="0.1" required={needsDimensions} value={form.length} placeholder={needsDimensions ? "Bắt buộc" : "Không bắt buộc"} onChange={(event) => update("length", event.target.value)} />
              <TextField label="Chiều rộng (cm)" type="number" min="0.1" max="1000" step="0.1" required={needsDimensions} value={form.width} placeholder={needsDimensions ? "Bắt buộc" : "Không bắt buộc"} onChange={(event) => update("width", event.target.value)} />
              <TextField label="Chiều cao (cm)" type="number" min="0.1" max="1000" step="0.1" required={needsDimensions} value={form.height} placeholder={needsDimensions ? "Bắt buộc" : "Không bắt buộc"} hint={needsDimensions ? "Hàng hóa cần đủ 3 chiều: cước tính theo cân nặng lớn hơn giữa khối lượng thực và khối lượng quy đổi (dài×rộng×cao/6000)." : "Thư/tài liệu chỉ cần khối lượng; kích thước không bắt buộc."} onChange={(event) => update("height", event.target.value)} />
            </div>
            <label className="mt-4 flex flex-col gap-[6px]">
              <span className="text-[11px] font-medium text-dt-muted">Ghi chú mặt hàng</span>
              <textarea value={form.itemNote} maxLength={1000} onChange={(event) => update("itemNote", event.target.value)} placeholder="Lưu ý riêng cho mặt hàng này..." rows={2} className="w-full resize-y rounded-dt border border-dt-border bg-dt-panel2 px-3 py-3 text-[13px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none" />
            </label>
          </Card>

          <Card>
            <CardLabel>Ghi chú</CardLabel>
            <label className="flex flex-col gap-[6px]">
              <span className="text-[11px] font-medium text-dt-muted">Lưu ý cho đơn hàng</span>
              <textarea value={form.note} maxLength={1000} onChange={(event) => update("note", event.target.value)} placeholder="Ví dụ: Gọi trước khi giao..." rows={4} className="w-full resize-y rounded-dt border border-dt-border bg-dt-panel2 px-3 py-3 text-[13px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none" />
            </label>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardLabel>Dịch vụ và thanh toán</CardLabel>
            <SelectField label="Loại dịch vụ" required value={form.serviceType} onChange={(event) => update("serviceType", event.target.value)}>
              {SERVICE_OPTIONS.map((option) => <option key={option.value} value={option.value} className="bg-dt-panel2">{option.label}</option>)}
            </SelectField>
            <TextField label="COD cần thu hộ" type="number" min="0" max="999999999999.99" step="0.01" value={form.codAmount} onChange={(event) => update("codAmount", event.target.value)} hint="Để 0 nếu đơn không thu hộ" />
            {prepayOrderId ? <PrepaymentModal orderId={prepayOrderId} closeLabel="Xem chi tiết đơn" onClose={() => router.push(`/orders/${prepayOrderId}`)} /> : null}
            <ShippingPaymentFields payer={shippingFeePayer} method={shippingPaymentMethod} onPayerChange={setShippingFeePayer} onMethodChange={setShippingPaymentMethod} fee={estimatedFee} feeHint={feeInputsReady ? undefined : "nhập khối lượng và kích thước hàng hóa để tính"} feeDetail={describeQuote(quote)} feeNote={quote && !quote.available ? quote.message : null} availability={paymentAvailability} />
          </Card>

          <Card className="border-dt-green/25 bg-dt-green/5">
            <div className="flex items-start gap-3"><Truck className="mt-0.5 shrink-0 text-dt-green" size={18} /><div><p className="text-[12px] font-medium">Mã vận đơn tự động</p><p className="mt-1 text-[11px] leading-5 text-dt-muted">Sau khi tạo, hệ thống sinh mã vận đơn và QR để bạn theo dõi đơn.</p></div></div>
          </Card>

          {attemptResolution ? (
            <div role="alert" className="space-y-3 rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-3 text-[12px] leading-5 text-red-200">
              <p>{attemptResolution.message}</p>
              {attemptResolution.canConfirm === false
                ? null
                : (
                  <Button type="button" variant="secondary" disabled={submitting} onClick={confirmAttemptResolution}>
                    Tôi đã kiểm tra và xác nhận bắt đầu yêu cầu mới
                  </Button>
                )}
            </div>
          ) : null}
          {formError ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] leading-5 text-red-200">{formError}</p> : null}

          <div className="flex flex-wrap gap-2">
            <Link href="/customer" className={buttonClassName("secondary")}>Hủy</Link>
            <Button type="submit" disabled={submitting || loadingContacts}>
              <CheckCircle2 size={15} />
              {submitting ? "Đang tạo đơn..." : "Tạo đơn hàng"}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
