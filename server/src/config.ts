function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}

const env = process.env.NODE_ENV ?? 'development';
const isProd = env === 'production';

export const config = {
  env,
  isProd,
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: req('DATABASE_URL', isProd ? undefined : 'postgres://postgres@localhost:5432/lastwish?host=/tmp'),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  // Public base URL of the site, used for Pesapal callback, IPN and recipient links.
  appUrl: req('APP_URL', process.env.RENDER_EXTERNAL_URL || (isProd ? undefined : 'http://localhost:8080')).replace(/\/$/, ''),
  // 32-byte key, base64. Encrypts private message content and recipient contacts.
  messageKey: req('MESSAGE_ENCRYPTION_KEY', isProd ? undefined : 'ZGV2LWtleS1kZXYta2V5LWRldi1rZXktZGV2LWtleSE='),
  // Separate secret for hashing participant references and tokens.
  hashSecret: req('TOKEN_HASH_SECRET', isProd ? undefined : 'dev-hash-secret'),
  runWorkerInProcess: process.env.RUN_WORKER === 'true',
  payments: {
    provider: (process.env.PAYMENT_PROVIDER ?? 'mock') as 'pesapal' | 'paystack' | 'mock',
    pesapalEnv: (process.env.PESAPAL_ENV ?? 'sandbox') as 'sandbox' | 'live',
    pesapalKey: process.env.PESAPAL_CONSUMER_KEY ?? '',
    pesapalSecret: process.env.PESAPAL_CONSUMER_SECRET ?? '',
    paystackSecret: process.env.PAYSTACK_SECRET_KEY ?? '',
  },
  email: {
    provider: (process.env.EMAIL_PROVIDER ?? 'console') as 'resend' | 'brevo' | 'smtp' | 'mailjet' | 'console',
    resendKey: process.env.RESEND_API_KEY ?? '',
    brevoKey: process.env.BREVO_API_KEY ?? '',
    mailjetKey: process.env.MAILJET_API_KEY ?? '',
    mailjetSecret: process.env.MAILJET_SECRET_KEY ?? '',
    from: process.env.EMAIL_FROM ?? 'The Last Wish <wishes@example.com>',
  },
  sms: {
    provider: (process.env.SMS_PROVIDER ?? 'console') as 'africastalking' | 'smsgate' | 'console',
    // SMS Gateway for Android (sms-gate.app): an Android phone sends the texts for the site (owner decision 16 Dec).
    gateUrl: process.env.SMSGATE_URL ?? 'https://api.sms-gate.app/3rdparty/v1/messages',
    gateUser: process.env.SMSGATE_USERNAME ?? '',
    gatePassword: process.env.SMSGATE_PASSWORD ?? '',
    atUsername: process.env.AT_USERNAME ?? 'sandbox',
    atApiKey: process.env.AT_API_KEY ?? '',
    atSenderId: process.env.AT_SENDER_ID ?? '',
  },
};

if (isProd && config.payments.provider === 'mock') {
  throw new Error('PAYMENT_PROVIDER=mock is not allowed in production');
}
