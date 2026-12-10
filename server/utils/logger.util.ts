import path from 'path';
import log4js from 'log4js';
import { isProdMode, isVercel } from '../configs/index.config';
import { logPath } from './path.util';

log4js.addLayout('json', (config) => {
    return (logEvent) => {
        return JSON.stringify(logEvent) + config.separator;
    };
});

log4js.configure(isVercel ? {
    appenders: { console: { type: 'console' } },
    categories: { default: { appenders: ['console'], level: 'info' } },
} : {
    appenders: {
        console: { type: 'console' },
        requestInfoFile: {
            type: 'file',
            filename: path.join(logPath, 'request-info.log'),
            maxLogSize: 3 * 1024 * 1024,
            backups: 3,
            compress: true,
            layout: { type: 'json', separator: ',' },
        },
        infoFile: {
            type: 'file',
            filename: path.join(logPath, 'info.log'),
            maxLogSize: 1024 * 1024,
            backups: 3,
            compress: true,
            layout: { type: 'json', separator: ',' },
        },
        errorFile: {
            type: 'file',
            filename: path.join(logPath, 'error.log'),
            maxLogSize: 1024 * 1024,
            backups: 3,
            compress: true,
            layout: { type: 'json', separator: ',' },
        },
    },
    categories: {
        info: { appenders: ['infoFile'], level: 'info' },
        error: { appenders: ['errorFile'], level: 'error' },
        requestInfo: { appenders: ['requestInfoFile'], level: 'info' },
        default: { appenders: ['console'], level: 'debug' },
    },
});

const consoleLogger = log4js.getLogger();

export const requestInfoLogger = isProdMode && !isVercel ? log4js.getLogger('requestInfo') : consoleLogger;

const infoLogger = isProdMode && !isVercel ? log4js.getLogger('info') : consoleLogger;

const errorLogger = isProdMode && !isVercel ? log4js.getLogger('error') : consoleLogger;

if (isProdMode && !isVercel) {
    Object.assign(infoLogger, {
        error: (message: any, ...args: any[]): void => {
            errorLogger.error(message, args);
        },
    });
}
export default infoLogger;
