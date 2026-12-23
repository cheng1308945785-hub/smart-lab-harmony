import express from 'express';
import cors from 'cors';
import api from './routes/api.js';
import { attachTraceId, AppError, errorHandler, sendOk } from './middleware/envelope.js';
import { getDay1LatestSensor } from './services/labService.js';
export function createApp() {
 const app=express();app.use(cors());app.use(express.json({limit:'512kb'}));app.use(attachTraceId);
 app.get('/health',(req,res,next)=>import('./services/labService.js').then(m=>m.health()).then(d=>sendOk(res,200,d)).catch(next));
 app.get('/api/sensor/latest',async(req,res,next)=>{try{if(typeof req.query.deviceId!=='string')throw new AppError(400,'VALIDATION_ERROR','deviceId is required');res.json(await getDay1LatestSensor(req.query.deviceId))}catch(e){next(e)}});
 app.use('/api/v1',api);app.use((_req,_res,next)=>next(new AppError(404,'VALIDATION_ERROR','Route not found')));app.use(errorHandler);return app;
}
