import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import axios from 'axios';
import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import { createHash, randomBytes } from 'crypto';
import { User, UserDocument } from '../../database/schemas/user.schema';
import {
  AuthResponse,
  AuthTokens,
  AuthUserResponse,
  GoogleUserProfile,
  JwtAccessPayload,
  JwtRefreshPayload,
} from './interfaces/auth-response.interface';
import { RequestUser } from './interfaces/request-user.interface';

@Injectable()
export class AuthService {
  private readonly accessTokenExpiresInSeconds = Number(process.env.JWT_ACCESS_TTL_SECONDS ?? 15 * 60);
  private readonly refreshTokenExpiresInSeconds = Number(process.env.JWT_REFRESH_TTL_SECONDS ?? 30 * 24 * 60 * 60);
  private readonly googleClientId = process.env.GOOGLE_CLIENT_ID ?? '';

  constructor(
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly jwtService: JwtService,
  ) {}

  async loginWithGoogle(idToken: string): Promise<AuthResponse> {
    const profile = await this.verifyGoogleIdToken(idToken);
    if (!profile.email) {
      throw this.unauthorized('Google account email missing');
    }

    const emailVerified =
      profile.email_verified === true ||
      profile.email_verified === 'true' ||
      profile.email_verified === '1';
    if (!emailVerified) {
      throw this.unauthorized('Google account email is not verified');
    }

    const user = await this.userModel
      .findOneAndUpdate(
        { email: profile.email.toLowerCase() },
        {
          $set: {
            email: profile.email.toLowerCase(),
            name: profile.name ?? profile.given_name ?? profile.email,
            picture: profile.picture,
            googleId: profile.sub,
            isActive: true,
            lastLoginAt: new Date(),
          },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        },
      )
      .exec();

    const tokens = await this.issueTokens(user);
    return {
      user: this.toAuthUser(user),
      tokens,
    };
  }

  async refreshTokens(refreshToken: string): Promise<AuthResponse> {
    const payload = await this.verifyRefreshToken(refreshToken);
    const user = await this.userModel.findById(payload.sub).exec();

    if (!user || !user.isActive) {
      throw this.unauthorized('User not found');
    }

    if (!user.refreshTokenHash || user.refreshTokenHash !== this.hashToken(refreshToken)) {
      throw this.unauthorized('Refresh token invalid');
    }

    if (user.refreshTokenExpiresAt && user.refreshTokenExpiresAt.getTime() < Date.now()) {
      throw this.unauthorized('Refresh token expired');
    }

    const tokens = await this.issueTokens(user);
    return {
      user: this.toAuthUser(user),
      tokens,
    };
  }

  async logout(userId: string): Promise<{ message: string }> {
    await this.userModel
      .updateOne(
        { _id: userId },
        {
          $unset: {
            refreshTokenHash: 1,
            refreshTokenExpiresAt: 1,
          },
        },
      )
      .exec();

    return { message: 'Logged out successfully' };
  }

  async getProfile(userId: string): Promise<AuthUserResponse | null> {
    const user = await this.userModel.findById(userId).lean().exec();
    return user ? this.toAuthUser(user) : null;
  }

  async verifyAccessToken(token: string): Promise<RequestUser> {
    try {
      const payload = await this.jwtService.verifyAsync<JwtAccessPayload>(token, {
        secret: this.getAccessSecret(),
      });

      if (payload.type !== 'access') {
        throw new Error('Invalid token type');
      }

      return {
        userId: payload.sub,
        email: payload.email,
      };
    } catch {
      throw this.unauthorized('Access token invalid or expired');
    }
  }

  private async verifyRefreshToken(token: string): Promise<JwtRefreshPayload> {
    try {
      const payload = await this.jwtService.verifyAsync<JwtRefreshPayload>(token, {
        secret: this.getRefreshSecret(),
      });

      if (payload.type !== 'refresh') {
        throw new Error('Invalid token type');
      }

      return payload;
    } catch {
      throw this.unauthorized('Refresh token invalid or expired');
    }
  }

  private async verifyGoogleIdToken(idToken: string): Promise<GoogleUserProfile> {
    try {
      const response = await axios.get<GoogleUserProfile>('https://oauth2.googleapis.com/tokeninfo', {
        params: {
          id_token: idToken,
        },
        timeout: 10000,
      });

      if (this.googleClientId && response.data.aud !== this.googleClientId) {
        throw new Error('Google token audience mismatch');
      }

      return response.data;
    } catch {
      throw this.unauthorized('Google token invalid');
    }
  }

  private async issueTokens(
    user: Pick<User, 'email'> & { id?: string; _id?: unknown },
  ): Promise<AuthTokens> {
    const userId = user.id ?? String(user._id);
    const accessPayload: JwtAccessPayload = {
      sub: userId,
      email: user.email,
      type: 'access',
    };
    const refreshPayload: JwtRefreshPayload = {
      sub: userId,
      email: user.email,
      type: 'refresh',
      jti: randomBytes(24).toString('hex'),
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: this.getAccessSecret(),
        expiresIn: this.accessTokenExpiresInSeconds,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: this.getRefreshSecret(),
        expiresIn: this.refreshTokenExpiresInSeconds,
      }),
    ]);
    await this.userModel
      .updateOne(
        { _id: userId },
        {
          $set: {
            refreshTokenHash: this.hashToken(refreshToken),
            refreshTokenExpiresAt: new Date(Date.now() + this.refreshTokenExpiresInSeconds * 1000),
          },
        },
      )
      .exec();

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresInSeconds: this.accessTokenExpiresInSeconds,
      refreshTokenExpiresInSeconds: this.refreshTokenExpiresInSeconds,
      tokenType: 'Bearer',
    };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private getAccessSecret(): string {
    return process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me';
  }

  private getRefreshSecret(): string {
    return process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret-change-me';
  }

  private unauthorized(message: string): UnauthorizedException {
    return new UnauthorizedException({
      status: 'error',
      message,
      timestamp: new Date(),
    });
  }

  private toAuthUser(user: Pick<User, 'email' | 'name' | 'picture' | 'isActive' | 'lastLoginAt'> & { _id?: unknown }): AuthUserResponse {
    return {
      id: String(user._id),
      email: user.email,
      name: user.name,
      picture: user.picture,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
    };
  }
}
