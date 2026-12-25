import express, { type Express } from 'express';
import cors from 'cors';
import api from './routes/api.js';
import { attachTraceId, AppError, errorHandler, sendOk } from './middleware/envelope.js';
import { getDay1LatestSensor, health } from './services/labService.js';

export function createApp(): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '512kb' }));
  app.use(attachTraceId);

  app.get('/health', async (_req, res) => {
    sendOk(res, 200, await health());
  });

  app.get('/api/sensor/latest', async (req, res) => {
    const { deviceId } = req.query;
    if (typeof deviceId !== 'string') {
      throw new AppError(400, 'VALIDATION_ERROR', 'deviceId is required');
    }
    res.json(await getDay1LatestSensor(deviceId));
  });

  app.use('/api/v1', api);
  app.use((_req, _res, next) => next(new AppError(404, 'VALIDATION_ERROR', 'Route not found')));
  app.use(errorHandler);
  return app;
}
