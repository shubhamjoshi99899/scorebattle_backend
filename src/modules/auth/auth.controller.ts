import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { CurrentUser } from './decorators/current-user.decorator';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { RequestUser } from './interfaces/request-user.interface';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('google')
  async loginWithGoogle(@Body() body: GoogleAuthDto): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.authService.loginWithGoogle(body.idToken));
  }

  @Post('refresh')
  async refresh(@Body() body: RefreshTokenDto): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.authService.refreshTokens(body.refreshToken));
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(@CurrentUser() user: RequestUser): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.authService.logout(user.userId));
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(@CurrentUser() user: RequestUser): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.authService.getProfile(user.userId));
  }
}
