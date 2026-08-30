import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { MoySkladError } from '../moysklad/moysklad.service';

/**
 * Turns upstream failures into messages the dashboard can actually show.
 * Without this a missing token or a permissions problem both surface as a bare
 * "Internal server error", which tells the user nothing about what to fix.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Api');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res.status(status).json(exception.getResponse());
      return;
    }

    if (exception instanceof MoySkladError) {
      // 1056 is MoySklad's "bad or expired credentials".
      const status =
        exception.status === 401 || exception.code === 1056
          ? HttpStatus.UNAUTHORIZED
          : exception.status === 403
            ? HttpStatus.FORBIDDEN
            : HttpStatus.BAD_GATEWAY;

      const hint =
        status === HttpStatus.UNAUTHORIZED
          ? ' — проверьте MOYSKLAD_TOKEN в .env'
          : status === HttpStatus.FORBIDDEN
            ? ' — у пользователя токена нет прав на этот отчёт'
            : '';

      this.logger.warn(`${exception.path}: ${exception.message}`);
      res.status(status).json({
        statusCode: status,
        message: `МойСклад: ${exception.message}${hint}`,
        code: exception.code,
        path: exception.path,
      });
      return;
    }

    const message = exception instanceof Error ? exception.message : String(exception);

    if (message.includes('MOYSKLAD_TOKEN')) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'Токен МоегоСклада не задан. Добавьте MOYSKLAD_TOKEN в moysklad-stats/.env и перезапустите сервер.',
      });
      return;
    }

    this.logger.error(message, exception instanceof Error ? exception.stack : undefined);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message,
    });
  }
}
