import "server-only";
import nodemailer from "nodemailer";
import { env } from "./env";
import { logger } from "./logger";

let transport: nodemailer.Transporter | undefined;

function getTransport() {
  transport ??= nodemailer.createTransport({
    host: env().SMTP_HOST,
    port: env().SMTP_PORT,
    secure: false,
  });
  return transport;
}

export async function sendMail(msg: { to: string; subject: string; text: string }) {
  await getTransport().sendMail({ from: env().MAIL_FROM, ...msg });
  // Never log the body: it may contain one-time links.
  logger.info({ subject: msg.subject }, "mail sent");
}
