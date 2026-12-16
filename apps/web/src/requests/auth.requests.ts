// Kiểu dữ liệu gửi lên của các API tài khoản.

/** Đăng ký. */
export interface RegisterReqBody {
  full_name: string;
  email: string;
  password: string;
  confirm_password: string;
  otp: string;
  phone?: string | null;
}

/** Xin OTP đăng ký. */
export interface RegisterOtpReqBody {
  email: string;
}

/** Đăng nhập. */
export interface LoginReqBody {
  email: string;
  password: string;
}

/** Đổi mật khẩu. */
export interface ChangePasswordReqBody {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/** Quên mật khẩu. */
export interface ForgotPasswordReqBody {
  email: string;
}

/** Kiểm tra OTP khôi phục. */
export interface VerifyPasswordRecoveryOtpReqBody {
  email: string;
  otp: string;
}

/** Đặt lại mật khẩu. */
export interface ResetPasswordReqBody {
  newPassword: string;
  confirmPassword: string;
}

/** Sửa hồ sơ. */
export interface UpdateUserProfileReqBody {
  fullName?: string;
  phone?: string | null;
  avatar?: string | null;
}
