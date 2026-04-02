import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from '../auth.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: { userId: string; email: string } }>();
    const authorization = request.headers.authorization;

    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException({
        status: 'error',
        message: 'Missing bearer token',
        timestamp: new Date(),
      });
    }

    const token = authorization.slice('Bearer '.length).trim();
    request.user = await this.authService.verifyAccessToken(token);
    return true;
  }
}
