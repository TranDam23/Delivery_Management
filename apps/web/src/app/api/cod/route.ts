// API /api/cod: Danh sách tiền thu hộ.

import type { NextRequest } from "next/server";
import { isCodHeldForReturn } from "@/lib/return-service";
import { z } from "zod";
import { CodTransactionStatus, OrderStatusCode, RoleCode } from "@delivery/shared";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { checkOrderViewAccess } from "@/lib/order-access";
import { scopedOrderIds } from "@/lib/order-scope";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { codStateLabel, computeCodFee, REMIT_METHOD_LABEL, type CodListItem, type CodState, type RemitMethod } from "@/lib/cod";
import { csvResponse, exportFilename, toCsv } from "@/lib/csv";

/** Đơn có thu hộ. */
interface CodOrderRow {
  id: string;
  tracking_code: string;
  cod_amount: number;
  order_statuses: { code: string } | null;
  sender: { name: string } | null;
}

/** Giao dịch thu hộ. */
interface CodTransactionRow {
  order_id: string;
  amount: number;
  status: string;
  collected_at: string | null;
  reconciled_at: string | null;
  collected_by: string | null;
  reconciled_by: string | null;
  remitted_at: string | null;
  handed_over_at: string | null;
  remit_method: string | null;
  remit_reference: string | null;
  remit_account: string | null;
  remit_fee: number | null;
  remit_amount: number | null;
}

/** Các cột giao dịch cần đọc. */
const TRANSACTION_COLUMNS = "order_id, amount, status, collected_at, reconciled_at, collected_by, reconciled_by, remitted_at, handed_over_at, remit_method, remit_reference, remit_account, remit_fee, remit_amount";
/** Các bộ lọc hợp lệ. */
const FILTERS = ["all", "pending", "collected", "reconciled", "void"];
/** Đơn đã hoàn hoặc hủy mà chưa từng thu COD thì không còn khoản COD nào cần thu. */
const NO_COLLECTION_STATUSES: string[] = [OrderStatusCode.RETURNING, OrderStatusCode.RETURNED, OrderStatusCode.CANCELLED];

/** Lập chỉ mục giao dịch theo đơn. */
function indexUniqueTransactions(rows: CodTransactionRow[]) {
  const byOrder = new Map<string, CodTransactionRow>();
  for (const row of rows) {
    if (byOrder.has(row.order_id)) return { map: null, error: `Có nhiều giao dịch COD cho đơn ${row.order_id}` };
    byOrder.set(row.order_id, row);
  }
  return { map: byOrder, error: null };
}

/** Xác định trạng thái tiền thu hộ. */
function deriveState(transaction: CodTransactionRow | undefined, orderStatus: string): CodState {
  if (transaction) return transaction.status as CodState;
  return NO_COLLECTION_STATUSES.includes(orderStatus) ? "void" : "pending";
}

/** Đổi đơn và giao dịch thành một dòng hiển thị. */
function toItem(order: CodOrderRow, transaction: CodTransactionRow | undefined): CodListItem {
  const orderStatus = order.order_statuses?.code ?? "";
  return {
    id: order.id,
    trackingCode: order.tracking_code,
    senderName: order.sender?.name ?? "—",
    amount: Number(order.cod_amount),
    orderStatus,
    codStatus: deriveState(transaction, orderStatus),
    collectedAt: transaction?.collected_at ?? null,
    reconciledAt: transaction?.reconciled_at ?? null,
    collectedBy: transaction?.collected_by ?? null,
    reconciledBy: transaction?.reconciled_by ?? null,
    remittedAt: transaction?.remitted_at ?? null,
    handedOverAt: transaction?.handed_over_at ?? null,
    remitMethod: (transaction?.remit_method ?? null) as RemitMethod | null,
    remitReference: transaction?.remit_reference ?? null,
    remitAccount: transaction?.remit_account ?? null,
    remitFee: Number(transaction?.remit_fee ?? 0),
    remitAmount: transaction?.remit_amount === null || transaction?.remit_amount === undefined ? null : Number(transaction.remit_amount),
  };
}

/** Kiểm tra hành động được yêu cầu. */
const actionSchema = z.discriminatedUnion("action", [
  z.object({
    orderId: z.string().uuid(),
    /** reconcile: đối chiếu tiền đã thu. */
    action: z.literal("reconcile"),
    note: z.string().trim().max(300).optional(),
  }),
  z.object({
    orderId: z.string().uuid(),
    /** remit: đã chuyển trả tiền COD cho người gửi (sau đối soát), kèm chứng từ. */
    action: z.literal("remit"),
    method: z.enum(["bank_transfer", "cash", "other"]),
    reference: z.string().trim().max(100).optional(),
    account: z.string().trim().max(200).optional(),
    note: z.string().trim().max(300).optional(),
  }),
]);

/** Định dạng thời gian theo giờ Việt Nam. */
function formatLocal(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "";
}

/** Tạo file CSV tiền thu hộ. */
function codCsv(items: CodListItem[]): string {
  return toCsv(
    ["Mã vận đơn", "Người gửi", "COD phải thu (đ)", "Trạng thái", "Thời gian thu", "Thời gian bưu cục nhận tiền", "Thời gian đối soát", "Thời gian chuyển trả", "Hình thức chuyển trả", "Mã giao dịch", "Phí dịch vụ COD (đ)", "Thực chuyển cho người gửi (đ)"],
    items.map((item) => [
      item.trackingCode,
      item.senderName,
      item.amount,
      codStateLabel(item.codStatus, item.remittedAt, item.handedOverAt, item.orderStatus),
      formatLocal(item.collectedAt),
      formatLocal(item.handedOverAt),
      formatLocal(item.reconciledAt),
      formatLocal(item.remittedAt),
      item.remitMethod ? REMIT_METHOD_LABEL[item.remitMethod] : "",
      item.remitReference ?? "",
      item.remittedAt ? item.remitFee : "",
      item.remitAmount ?? "",
    ]),
  );
}

/** Đọc cài đặt dạng số. */
async function numberSetting(db: ReturnType<typeof getSupabaseServiceClient>, key: string, fallback: number): Promise<number> {
  const { data } = await db.from("system_settings").select("value").eq("key", key).maybeSingle();
  const value = Number(data?.value);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Danh sách tiền thu hộ. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER && auth.roleCode !== RoleCode.CUSTOMER && auth.roleCode !== RoleCode.DELIVERY_STAFF) return fail("Forbidden", 403);
  const page = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("page")) || 1));
  // export=1: xuất toàn bộ (tối đa 5000 đơn) theo bộ lọc hiện tại ra tệp CSV thay vì phân trang.
  const exporting = request.nextUrl.searchParams.get("export") === "1";
  const pageSize = exporting ? 5000 : 20;
  const statusFilter = request.nextUrl.searchParams.get("status") ?? "all";
  if (!FILTERS.includes(statusFilter)) return fail("Trạng thái COD không hợp lệ", 400);
  const scope = await scopedOrderIds(auth);
  if (scope.error) return fail(scope.error, scope.status ?? (scope.error === "Forbidden" ? 403 : 500));
  if (scope.ids !== null && !scope.ids.length) return ok({ items: [], total: 0, page, pageSize });
  const db = getSupabaseServiceClient();
  const feeConfig = { feePercent: await numberSetting(db, "COD_FEE_PERCENT", 0), feeMin: await numberSetting(db, "COD_FEE_MIN", 0) };
  if (statusFilter !== "all") {
    const batchSize = 1000;
    const matchingOrders: CodOrderRow[] = [];
    const matchingTransactions = new Map<string, CodTransactionRow>();
    let total = 0;

    for (let from = 0; ; from += batchSize) {
      let orderQuery = db.from("orders")
        .select("id, tracking_code, cod_amount, order_statuses(code), sender:contacts!orders_sender_id_fkey(name)")
        .gt("cod_amount", 0)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + batchSize - 1);
      if (scope.ids !== null) orderQuery = orderQuery.in("id", scope.ids);
      const { data: orderRows, error: orderError } = await orderQuery;
      if (orderError) return fail(orderError.message, 500);
      const orders = (orderRows ?? []) as unknown as CodOrderRow[];
      if (!orders.length) break;

      const { data: transactionRows, error: transactionError } = await db
        .from("cod_transactions")
        .select(TRANSACTION_COLUMNS)
        .in("order_id", orders.map((order) => order.id));
      if (transactionError) return fail(transactionError.message, 500);
      const indexed = indexUniqueTransactions((transactionRows ?? []) as unknown as CodTransactionRow[]);
      if (indexed.error) return fail(indexed.error, 500);
      const byOrder = indexed.map!;

      for (const order of orders) {
        const transaction = byOrder.get(order.id);
        if (deriveState(transaction, order.order_statuses?.code ?? "") !== statusFilter) continue;
        if (total >= (page - 1) * pageSize && matchingOrders.length < pageSize) {
          matchingOrders.push(order);
          if (transaction) matchingTransactions.set(order.id, transaction);
        }
        total += 1;
      }
      if (orders.length < batchSize) break;
    }

    /** Các dòng sau khi lọc. */
    const filteredItems = matchingOrders.map((order) => toItem(order, matchingTransactions.get(order.id)));
    if (exporting) return csvResponse(exportFilename("cod"), codCsv(filteredItems));
    return ok({ items: filteredItems, total, page, pageSize, ...feeConfig });
  }

  let query = db.from("orders").select("id, tracking_code, cod_amount, order_statuses(code), sender:contacts!orders_sender_id_fkey(name)", { count: "exact" })
    .gt("cod_amount", 0).order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  if (scope.ids !== null) query = query.in("id", scope.ids);
  const { data: orders, error, count } = await query;
  if (error) return fail(error.message, 500);
  /** Danh sách mã cần tra cứu tiếp. */
  const ids = (orders ?? []).map((row) => row.id);
  const { data: transactions, error: transactionError } = ids.length
    ? await db.from("cod_transactions").select(TRANSACTION_COLUMNS).in("order_id", ids)
    : { data: [], error: null };
  if (transactionError) return fail(transactionError.message, 500);
  const indexed = indexUniqueTransactions((transactions ?? []) as unknown as CodTransactionRow[]);
  if (indexed.error) return fail(indexed.error, 500);
  const byOrder = indexed.map!;
  /** Danh sách đã đổi sang dạng trả cho giao diện. */
  const items: CodListItem[] = ((orders ?? []) as unknown as CodOrderRow[]).map((order) => toItem(order, byOrder.get(order.id)));
  if (exporting) return csvResponse(exportFilename("cod"), codCsv(items));
  return ok({ items, total: count ?? 0, page, pageSize, ...feeConfig });
}

/** Đối soát: chỉ xác nhận số tiền đã thu khớp với đơn. Chuyển trả: ghi nhận đã trả tiền cho người gửi kèm chứng từ. */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const rawBody = await request.json().catch(() => null) as Record<string, unknown> | null;
  // Bản cũ của giao diện không gửi "action" cho thao tác đối soát.
  const parsed = actionSchema.safeParse(rawBody && rawBody.action === undefined ? { ...rawBody, action: "reconcile" } : rawBody);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ", 400);
  const input = parsed.data;
  const db = getSupabaseServiceClient();
  const access = await checkOrderViewAccess(db, auth, input.orderId);
  if (!access.allowed) return fail(access.error, access.status);
  const { data: order, error: orderError } = await db.from("orders")
    .select("id, cod_amount, order_statuses(code)").eq("id", input.orderId).maybeSingle();
  if (orderError) return fail(orderError.message, 500);
  if (!order || Number(order.cod_amount) <= 0) return fail("Đơn không có COD", 409);

  if (input.action === "remit") {
    if (input.method === "bank_transfer" && !input.reference) return fail("Chuyển khoản phải ghi mã giao dịch ngân hàng để đối chiếu", 400);
    if (await isCodHeldForReturn(input.orderId)) return fail("Đơn đang có yêu cầu trả hàng nên tiền COD được giữ lại, chưa chuyển cho người gửi", 409);
    const { data: current, error: currentError } = await db.from("cod_transactions")
      .select("amount").eq("order_id", input.orderId).eq("status", CodTransactionStatus.RECONCILED).is("remitted_at", null).maybeSingle();
    if (currentError) return fail(currentError.message, 500);
    if (!current) return fail("Chỉ chuyển trả được khoản COD đã đối soát và chưa chuyển trả", 409);

    const amount = Number(current.amount);
    const fee = computeCodFee(amount, await numberSetting(db, "COD_FEE_PERCENT", 0), await numberSetting(db, "COD_FEE_MIN", 0));
    const net = amount - fee;
    const { data: remitted, error: remitError } = await db.from("cod_transactions")
      .update({
        remitted_at: new Date().toISOString(),
        remitted_by: auth.userId,
        remit_note: input.note ?? null,
        remit_method: input.method,
        remit_reference: input.reference ?? null,
        remit_account: input.account ?? null,
        remit_fee: fee,
        remit_amount: net,
      })
      .eq("order_id", input.orderId).eq("status", CodTransactionStatus.RECONCILED).is("remitted_at", null)
      .select("id, amount").maybeSingle();
    if (remitError) return fail(remitError.message, 500);
    if (!remitted) return fail("Khoản COD vừa được chuyển trả bởi người khác. Hãy làm mới danh sách.", 409);
    await writeAuditLog({
      userId: auth.userId, action: "COD_REMITTED", entityType: "order", entityId: input.orderId,
      newData: { amount, fee, net, method: input.method, reference: input.reference ?? null, account: input.account ?? null, note: input.note ?? null },
      request,
    });
    return ok({ orderId: input.orderId, remitted: true, amount, fee, net });
  }

  if (order.order_statuses?.code !== OrderStatusCode.DELIVERED) return fail("Chỉ đối soát đơn đã giao thành công", 409);
  const { data: transaction, error: transactionError } = await db.from("cod_transactions")
    .select("id, amount, status, collected_by, collected_at, handed_over_at")
    .eq("order_id", input.orderId).maybeSingle();
  if (transactionError) return fail(transactionError.message, 500);
  if (!transaction || transaction.status !== CodTransactionStatus.COLLECTED || !transaction.collected_by || !transaction.collected_at) {
    return fail("Đơn chưa được ghi nhận thu COD hoặc đã đối soát", 409);
  }
  if (!transaction.handed_over_at) return fail("Shipper chưa nộp tiền COD về bưu cục hoặc bưu cục chưa xác nhận phiếu nộp. Chưa thể đối soát.", 409);
  if (Number(transaction.amount) !== Number(order.cod_amount)) return fail("Tiền đã thu không khớp tiền COD của đơn", 409);
  const { data: deliveredStatus, error: deliveredStatusError } = await db.from("order_statuses")
    .select("id")
    .eq("code", OrderStatusCode.DELIVERED)
    .maybeSingle();
  if (deliveredStatusError) return fail(deliveredStatusError.message, 500);
  if (!deliveredStatus) return fail("Thiếu trạng thái giao thành công", 500);
  const { data: proof, error: proofError } = await db.from("delivery_events").select("id")
    .eq("order_id", input.orderId).eq("status_id", deliveredStatus.id).not("image_url", "is", null).limit(1).maybeSingle();
  if (proofError) return fail(proofError.message, 500);
  if (!proof) return fail("Chưa có ảnh xác thực giao hàng", 409);
  const { data: reconciled, error: updateError } = await db.from("cod_transactions")
    .update({ status: CodTransactionStatus.RECONCILED, reconciled_at: new Date().toISOString(), reconciled_by: auth.userId })
    .eq("id", transaction.id).eq("status", CodTransactionStatus.COLLECTED)
    .select("id").maybeSingle();
  if (updateError) return fail(updateError.message, 500);
  if (!reconciled) return fail("COD đã được đối soát bởi người khác. Hãy làm mới danh sách.", 409);
  await writeAuditLog({ userId: auth.userId, action: "COD_RECONCILED", entityType: "order", entityId: input.orderId, oldData: { status: CodTransactionStatus.COLLECTED }, newData: { status: CodTransactionStatus.RECONCILED, amount: Number(transaction.amount) }, request });
  return ok({ orderId: input.orderId, status: CodTransactionStatus.RECONCILED });
}
