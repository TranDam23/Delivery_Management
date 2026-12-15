import { z } from "zod";
import type { RegisterOtpReqBody, RegisterReqBody } from "@/requests/auth.requests";

const phonePattern = /^\+?[0-9\s().-]{9,20}$/;

export const registerSchema = z
  .object({
    full_name: z.string().trim().min(1, "Vui lòng nhập họ và tên").max(120),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Email không hợp lệ")
      .max(254),
    password: z
      .string()
      .min(8, "Mật khẩu phải có ít nhất 8 ký tự")
      .regex(/[A-Z]/, "Mật khẩu phải có ít nhất một chữ hoa")
      .regex(/[a-z]/, "Mật khẩu phải có ít nhất một chữ thường")
      .regex(/[0-9]/, "Mật khẩu phải có ít nhất một chữ số"),
    confirm_password: z.string().min(1, "Vui lòng nhập xác nhận mật khẩu"),
    otp: z.string().trim().regex(/^\d{6,8}$/, "Mã OTP phải gồm 6 đến 8 chữ số"),
    phone: z
      .string()
      .trim()
      .refine((value) => value === "" || phonePattern.test(value), {
        message: "Số điện thoại không hợp lệ",
      })
      .transform((value) => (value === "" ? null : value))
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.password !== value.confirm_password) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirm_password"],
        message: "Xác nhận mật khẩu không khớp",
      });
    }
  });

export const registerOtpSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Email không hợp lệ")
      .max(254),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email("Email không hợp lệ"),
    password: z.string().min(1, "Vui lòng nhập mật khẩu"),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại"),
    newPassword: z
      .string()
      .min(8, "Mật khẩu mới phải có ít nhất 8 ký tự")
      .regex(/[A-Z]/, "Mật khẩu mới phải có ít nhất một chữ hoa")
      .regex(/[a-z]/, "Mật khẩu mới phải có ít nhất một chữ thường")
      .regex(/[0-9]/, "Mật khẩu mới phải có ít nhất một chữ số"),
    confirmPassword: z.string().min(1, "Vui lòng nhập xác nhận mật khẩu mới"),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Email không hợp lệ")
      .max(254),
  })
  .strict();

export const verifyPasswordRecoveryOtpSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Email không hợp lệ")
      .max(254),
    otp: z.string().trim().regex(/^\d{6,8}$/, "Mã OTP phải gồm 6 đến 8 chữ số"),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    newPassword: z
      .string()
      .min(8, "Mật khẩu mới phải có ít nhất 8 ký tự")
      .regex(/[A-Z]/, "Mật khẩu mới phải có ít nhất một chữ hoa")
      .regex(/[a-z]/, "Mật khẩu mới phải có ít nhất một chữ thường")
      .regex(/[0-9]/, "Mật khẩu mới phải có ít nhất một chữ số"),
    confirmPassword: z.string().min(1, "Vui lòng nhập xác nhận mật khẩu mới"),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.newPassword !== value.confirmPassword) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmPassword"],
        message: "confirmPassword must match newPassword",
      });
    }
  });

export const updateUserProfileSchema = z
  .object({
    fullName: z.string().trim().min(1, "fullName must not be empty").optional(),
    phone: z.string().nullable().optional(),
    avatar: z.string().nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.fullName !== undefined ||
      value.phone !== undefined ||
      value.avatar !== undefined,
    { message: "At least one profile field is required" },
  );

export type RegisterValidationResult =
  | { success: true; data: RegisterReqBody }
  | { success: false; error: string };

export function validateRegisterInput(body: unknown): RegisterValidationResult {
  const result = registerSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type RegisterOtpValidationResult =
  | { success: true; data: RegisterOtpReqBody }
  | { success: false; error: string };

export function validateRegisterOtpInput(
  body: unknown,
): RegisterOtpValidationResult {
  const result = registerOtpSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type LoginValidationResult =
  | { success: true; data: import("@/requests/auth.requests").LoginReqBody }
  | { success: false; error: string };

export function validateLoginInput(body: unknown): LoginValidationResult {
  const result = loginSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type ChangePasswordValidationResult =
  | {
      success: true;
      data: import("@/requests/auth.requests").ChangePasswordReqBody;
    }
  | { success: false; error: string };

export function validateChangePasswordInput(
  body: unknown,
): ChangePasswordValidationResult {
  const result = changePasswordSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type ForgotPasswordValidationResult =
  | {
      success: true;
      data: import("@/requests/auth.requests").ForgotPasswordReqBody;
    }
  | { success: false; error: string };

export function validateForgotPasswordInput(
  body: unknown,
): ForgotPasswordValidationResult {
  const result = forgotPasswordSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type VerifyPasswordRecoveryOtpValidationResult =
  | {
      success: true;
      data: import("@/requests/auth.requests").VerifyPasswordRecoveryOtpReqBody;
    }
  | { success: false; error: string };

export function validateVerifyPasswordRecoveryOtpInput(
  body: unknown,
): VerifyPasswordRecoveryOtpValidationResult {
  const result = verifyPasswordRecoveryOtpSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type ResetPasswordValidationResult =
  | {
      success: true;
      data: import("@/requests/auth.requests").ResetPasswordReqBody;
    }
  | { success: false; error: string };

export function validateResetPasswordInput(
  body: unknown,
): ResetPasswordValidationResult {
  const result = resetPasswordSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export type UpdateUserProfileValidationResult =
  | {
      success: true;
      data: import("@/requests/auth.requests").UpdateUserProfileReqBody;
    }
  | { success: false; error: string };

export function validateUpdateUserProfileInput(
  body: unknown,
): UpdateUserProfileValidationResult {
  const result = updateUserProfileSchema.safeParse(body);
  if (result.success) return { success: true, data: result.data };

  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");
  return { success: false, error: `Validation failed: ${message}` };
}

export function validateAuthorizationHeader(
  header: string | null,
): { success: true; token: string } | { success: false; error: string } {
  if (!header) {
    return { success: false, error: "Authorization header is required" };
  }

  const match = /^Bearer\s+(\S+)$/.exec(header);
  if (!match?.[1]) {
    return {
      success: false,
      error: "Authorization header must use the Bearer token format",
    };
  }

  return { success: true, token: match[1] };
}
