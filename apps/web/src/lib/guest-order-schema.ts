// Kiểm tra dữ liệu khách tạo đơn không cần tài khoản.

import { z } from "zod";
import { DIMENSIONS_REQUIRED_MESSAGE, dimensionsRequired, WEIGHT_REQUIRED_MESSAGE } from "@/lib/item-types";
import { shippingFeePayerSchema, shippingPaymentMethodSchema } from "@/lib/shipping-payment";

/** Email hợp lệ. */
export const guestEmailSchema = z.string().trim().toLowerCase().email().max(254);
/** Số điện thoại 10 chữ số bắt đầu bằng 0. */
export const guestPhoneSchema = z.string().regex(/^0\d{9}$/, "Số điện thoại phải có 10 chữ số và bắt đầu bằng 0.");
/** Thông tin người và địa chỉ. */
const addressSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: guestPhoneSchema,
  addressLine: z.string().trim().min(3).max(300),
  province: z.string().trim().min(2).max(100),
  district: z.string().trim().max(100),
  ward: z.string().trim().min(2).max(100),
  // Vị trí ghim trên bản đồ (tùy chọn): form cũ chưa gửi các trường này.
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
  place_id: z.string().max(300).nullable().optional(),
  formatted_address: z.string().max(500).nullable().optional(),
  location_source: z.enum(["MAP_PIN", "PLACES", "GEOCODED", "DEVICE_GPS"]).nullable().optional(),
});
/** Dữ liệu tạo đơn của khách. */
export const guestOrderSchema = z.object({
  email: guestEmailSchema,
  otp: z.string().trim().regex(/^\d{6,8}$/, "Mã OTP không hợp lệ."),
  sender: addressSchema,
  receiver: addressSchema.extend({ email: guestEmailSchema }),
  serviceType: z.enum(["standard", "express", "same_day"]),
  // Permit a previously opened guest form to omit both fields during rollout.
  shippingFeePayer: shippingFeePayerSchema.optional(),
  shippingPaymentMethod: shippingPaymentMethodSchema.optional(),
  codAmount: z.number().finite().nonnegative().max(1000000000),
  note: z.string().trim().max(1000),
  item: z.object({
    name: z.string().trim().min(1).max(200),
    type: z.string().trim().max(100),
    quantity: z.number().int().positive().max(10000),
    weight: z.number({ required_error: WEIGHT_REQUIRED_MESSAGE, invalid_type_error: WEIGHT_REQUIRED_MESSAGE }).finite().positive(WEIGHT_REQUIRED_MESSAGE).max(10000),
    // Kích thước kiện (cm). Form cũ chưa gửi các trường này nên để tùy chọn.
    length: z.number().finite().positive().max(1000).nullable().optional(),
    width: z.number().finite().positive().max(1000).nullable().optional(),
    height: z.number().finite().positive().max(1000).nullable().optional(),
    declaredValue: z.number().finite().nonnegative().max(1000000000).nullable(),
    note: z.string().trim().max(1000),
  }).superRefine((item, context) => {
    if (dimensionsRequired(item.type) && (!item.length || !item.width || !item.height)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["length"], message: DIMENSIONS_REQUIRED_MESSAGE });
    }
  }),
});

/** Dữ liệu khách tra cứu đơn. */
export const guestLookupSchema = z.object({
  email: guestEmailSchema,
  phone: guestPhoneSchema.optional(),
  otp: z.string().trim().regex(/^\d{6,8}$/).optional(),
  lookupToken: z.string().max(2000).optional(),
  page: z.number().int().positive().max(10000).default(1),
}).refine((value) => Boolean(value.otp || value.lookupToken), "Cần OTP email để tra cứu.");
