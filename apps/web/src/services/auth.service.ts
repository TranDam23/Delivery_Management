// Nghiệp vụ đăng ký và đăng nhập.

import {
  normalizeRoleCode,
  RoleCode,
  UserStatus,
  type AuthenticatedUser,
} from "@delivery/shared";
import {
  hashPassword,
  getAuthTokenExpiresAt,
  hashRefreshToken,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from "@/lib/auth";
import type { LoginReqBody, RegisterReqBody } from "@/requests/auth.requests";
import type { PublicUser } from "@/models/schemas/User.schema";
import { AuthRepository } from "@/repositories/auth.repository";
import { RoleRepository } from "@/repositories/role.repository";
import { UserRepository } from "@/repositories/user.repository";
import { RefreshTokenRepository } from "@/repositories/refresh-token.repository";
import { sendEmailOtp, verifyEmailOtp } from "@/lib/guest-email-otp";

/** Service xác thực. */
export class AuthService {
  constructor(
    private readonly users?: UserRepository,
    private readonly roles?: RoleRepository,
    private readonly authRepository?: AuthRepository,
    private readonly refreshTokenRepository?: RefreshTokenRepository,
  ) {}

  /** Gửi OTP nếu email chưa đăng ký. */
  async requestRegistrationOtp(emailInput: string): Promise<void> {
    if (!this.users) {
      throw new Error("Registration repositories are not configured");
    }

    const email = emailInput.trim().toLowerCase();
    const existingUser = await this.users.findByEmail(email);
    if (existingUser) {
      throw new Error("An account with this email already exists");
    }

    const sendError = await sendEmailOtp(email);
    if (sendError) throw new Error("Unable to send verification code");
  }

  /** Kiểm tra OTP và tạo tài khoản khách hàng. */
  async register(input: RegisterReqBody): Promise<PublicUser> {
    if (!this.users || !this.roles) {
      throw new Error("Registration repositories are not configured");
    }

    const email = input.email.trim().toLowerCase();
    const existingUser = await this.users.findByEmail(email);
    if (existingUser) {
      throw new Error("An account with this email already exists");
    }

    const customerRole = await this.roles.findByCode(RoleCode.CUSTOMER);
    if (!customerRole) throw new Error("The customer role is not configured");

    let verified: { userId: string; emailConfirmed: boolean } | null;
    try {
      verified = await verifyEmailOtp(email, input.otp);
    } catch {
      throw new Error("Email verification service unavailable");
    }
    if (!verified || !verified.emailConfirmed) {
      throw new Error("Email verification failed");
    }

    return this.users.createUser({
      role_id: customerRole.id,
      full_name: input.full_name.trim(),
      email,
      password_hash: await hashPassword(input.password),
      phone: input.phone ?? null,
      status: UserStatus.ACTIVE,
    });
  }

  /** Kiểm tra mật khẩu và cấp token. */
  async login(input: LoginReqBody): Promise<{
    user: AuthenticatedUser;
    accessToken: string;
    refreshToken: string;
  }> {
    if (!this.authRepository || !this.refreshTokenRepository) {
      throw new Error("Authentication repositories are not configured");
    }

    const user = await this.authRepository.findUserByEmail(
      input.email.trim().toLowerCase(),
    );
    if (!user) throw new Error("Email hoặc mật khẩu không đúng");
    if (user.status !== UserStatus.ACTIVE) {
      throw new Error("Account is not active");
    }

    const passwordMatches = await verifyPassword(input.password, user.password_hash);
    if (!passwordMatches) throw new Error("Email hoặc mật khẩu không đúng");

    const roleCode = normalizeRoleCode(user.roleCode);
    if (!roleCode) throw new Error("Account role is invalid");

    await this.authRepository.updateLastLoginAt(user.id);

    const accessToken = signAuthToken({
      userId: user.id,
      roleCode,
      tokenType: "access",
    });
    const refreshToken = signAuthToken({
      userId: user.id,
      roleCode,
      tokenType: "refresh",
    });

    await this.refreshTokenRepository.create({
      user_id: user.id,
      token_hash: hashRefreshToken(refreshToken),
      expires_at: getAuthTokenExpiresAt(refreshToken),
    });

    return {
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        province: user.province,
        warehouse_id: user.warehouse_id,
        avatar: user.avatar,
        roleCode,
      },
      accessToken,
      refreshToken,
    };
  }

  /** Kết thúc phiên đăng nhập. */
  logout(accessToken: string): { message: string } {
    const token = verifyAuthToken(accessToken);
    if (token.tokenType !== "access") {
      throw new Error("Invalid access token");
    }

    return { message: "Logout successful" };
  }
}
