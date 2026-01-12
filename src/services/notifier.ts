import nodemailer from 'nodemailer';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

export type NotifierProvider = 'SMTP' | 'SES';

interface NotifierConfig {
  provider: NotifierProvider;
  from: string;
  replyTo?: string;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user?: string;
    pass?: string;
  } | null;
  ses: {
    region: string;
    configurationSet?: string;
  } | null;
}

let cachedTransport: nodemailer.Transporter | null = null;
let cachedSesClient: SESClient | null = null;
let cachedConfig: NotifierConfig | null = null;

export function parseEmailList(value: string): string[] {
  const entries = value
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return Array.from(new Set(entries));
}

function readConfig(): NotifierConfig {
  const provider = (process.env.NOTIFIER_PROVIDER || 'SMTP').toUpperCase();
  if (provider !== 'SMTP' && provider !== 'SES') {
    throw new Error('NOTIFIER_PROVIDER must be SMTP or SES');
  }
  const from = process.env.NOTIFY_FROM;
  if (!from) {
    throw new Error('NOTIFY_FROM is required');
  }
  const replyTo = process.env.NOTIFY_REPLY_TO;

  let smtp: NotifierConfig['smtp'] = null;
  let ses: NotifierConfig['ses'] = null;

  if (provider === 'SMTP') {
    const host = process.env.SMTP_HOST;
    const portRaw = process.env.SMTP_PORT;
    if (!host || !portRaw) {
      throw new Error('SMTP_HOST and SMTP_PORT are required');
    }
    const port = Number.parseInt(portRaw, 10);
    if (Number.isNaN(port)) {
      throw new Error('SMTP_PORT must be a number');
    }
    const secure = (process.env.SMTP_SECURE || 'false').toLowerCase() === 'true';
    smtp = {
      host,
      port,
      secure,
      user: process.env.SMTP_USER || undefined,
      pass: process.env.SMTP_PASS || undefined,
    };
  }

  if (provider === 'SES') {
    const region = process.env.AWS_REGION || 'ap-northeast-1';
    ses = {
      region,
      configurationSet: process.env.SES_CONFIGURATION_SET || undefined,
    };
  }

  return {
    provider,
    from,
    replyTo: replyTo || undefined,
    smtp,
    ses,
  };
}

function getConfig(): NotifierConfig {
  if (!cachedConfig) {
    cachedConfig = readConfig();
  }
  return cachedConfig;
}

function getTransporter(config: NotifierConfig): nodemailer.Transporter {
  if (!cachedTransport) {
    if (!config.smtp) {
      throw new Error('SMTP config missing');
    }
    cachedTransport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user
        ? {
            user: config.smtp.user,
            pass: config.smtp.pass || '',
          }
        : undefined,
    });
  }
  return cachedTransport;
}

function getSesClient(config: NotifierConfig): SESClient {
  if (!cachedSesClient) {
    if (!config.ses) {
      throw new Error('SES config missing');
    }
    cachedSesClient = new SESClient({ region: config.ses.region });
  }
  return cachedSesClient;
}

export async function sendNotification(input: {
  to: string[];
  subject: string;
  text: string;
}): Promise<void> {
  const config = getConfig();
  if (input.to.length === 0) {
    throw new Error('notify recipients required');
  }

  if (config.provider === 'SMTP') {
    const transporter = getTransporter(config);
    await transporter.sendMail({
      from: config.from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      replyTo: config.replyTo,
    });
    return;
  }

  const sesClient = getSesClient(config);
  await sesClient.send(
    new SendEmailCommand({
      Destination: {
        ToAddresses: input.to,
      },
      Source: config.from,
      ReplyToAddresses: config.replyTo ? [config.replyTo] : undefined,
      Message: {
        Subject: { Data: input.subject },
        Body: { Text: { Data: input.text } },
      },
      ConfigurationSetName: config.ses?.configurationSet,
    }),
  );
}

export function getNotifierProvider(): NotifierProvider {
  const config = getConfig();
  return config.provider;
}
