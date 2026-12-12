import pino from 'pino';

// Structured logs. Personal data and secrets are redacted by path; never log request bodies whole.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'tema' },
  redact: {
    paths: [
      'password',
      '*.password',
      'token',
      '*.token',
      'secret',
      '*.secret',
      'code',
      '*.code',
      'email',
      '*.email',
      'phone',
      '*.phone',
      'headers.cookie',
      'headers.authorization',
    ],
    censor: '[redacted]',
  },
});
