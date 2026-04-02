export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresInSeconds: number;
  refreshTokenExpiresInSeconds: number;
  tokenType: 'Bearer';
};

export type AuthUserResponse = {
  id: string;
  email: string;
  name: string;
  picture?: string;
  isActive: boolean;
  lastLoginAt: Date;
};

export type AuthResponse = {
  user: AuthUserResponse;
  tokens: AuthTokens;
};

export type JwtAccessPayload = {
  sub: string;
  email: string;
  type: 'access';
};

export type JwtRefreshPayload = {
  sub: string;
  email: string;
  type: 'refresh';
  jti: string;
};

export type GoogleUserProfile = {
  sub: string;
  email: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
  given_name?: string;
  family_name?: string;
  aud?: string;
};
