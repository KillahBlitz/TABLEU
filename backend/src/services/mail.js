import nodemailer from 'nodemailer';

export const mailConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM && process.env.APP_ORIGIN);
export const sendPasswordReset = async (email, token) => {
  if (!mailConfigured()) return false;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', requireTLS: process.env.NODE_ENV === 'production',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
    connectionTimeout: 10000, socketTimeout: 15000, logger: false, debug: false
  });
  const url = new URL('/restablecer', process.env.APP_ORIGIN);
  url.hash = new URLSearchParams({ token }).toString();
  await transport.sendMail({ from: process.env.SMTP_FROM, to: email, subject: 'Restablece tu contraseña de TABLEU',
    text: `Recibimos una solicitud para cambiar tu contraseña de TABLEU.\n\nAbre este enlace en los próximos 20 minutos:\n${url}\n\nSi no lo solicitaste, ignora este correo. Tu contraseña no ha cambiado.` });
  return true;
};
