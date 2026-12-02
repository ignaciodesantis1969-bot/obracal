import { createHash } from 'node:crypto';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  try {
    const idToken = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!idToken) return res.status(401).json({ success: false, error: 'Autenticación requerida.' });

    const firebaseApiKey = process.env.FIREBASE_WEB_API_KEY;
    const resendApiKey = process.env.RESEND_API_KEY;
    const resendFrom = process.env.RESEND_FROM_EMAIL;
    const variablesFaltantes = [
      ['FIREBASE_WEB_API_KEY', firebaseApiKey],
      ['RESEND_API_KEY', resendApiKey],
      ['RESEND_FROM_EMAIL', resendFrom],
    ].filter(([, valor]) => !String(valor || '').trim()).map(([nombre]) => nombre);
    if (variablesFaltantes.length) {
      return res.status(500).json({
        success: false,
        error: `Faltan variables de entorno en Vercel: ${variablesFaltantes.join(', ')}.`,
      });
    }

    const authResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!authResponse.ok) return res.status(401).json({ success: false, error: 'Sesión inválida o vencida.' });

    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const toRaw = String(payload.to || '').trim();
    const toMatch = toRaw.match(/<([^<>]+)>/);
    const to = (toMatch ? toMatch[1] : toRaw).trim();
    const invoiceNumber = String(payload.invoiceNumber || '').trim();
    const supplier = String(payload.supplier || '').trim();
    const existingCode = String(payload.existingCode || '').trim();
    const pendingId = String(payload.pendingId || '').trim();
    const existingId = String(payload.existingId || '').trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || !invoiceNumber || !existingId) {
      return res.status(400).json({ success: false, error: 'Faltan datos válidos para notificar el duplicado.' });
    }

    const messageId = String(payload.messageId || '').trim();
    const headers = {};
    if (messageId.length <= 500 && /^[<]?[A-Za-z0-9.!#$%&'*+/=?^_`{|}~@:-]+[>]?$/.test(messageId)) {
      headers['In-Reply-To'] = messageId.startsWith('<') ? messageId : `<${messageId}>`;
      headers.References = headers['In-Reply-To'];
    }

    const detalleExistente = existingCode ? ` Ya figura en el sistema con el código ${existingCode}.` : ' Ya figura registrada en el sistema.';
    const texto = `Hola,\n\nLa factura ${invoiceNumber}${supplier ? ` de ${supplier}` : ''} ya existe.${detalleExistente}\nNo se registró nuevamente.\n\nSaludos.`;
    const idempotencyKey = createHash('sha256').update(`${pendingId || `${to}:${invoiceNumber}`}:${existingId}:factura-duplicada`).digest('hex');
    const resendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        from: resendFrom,
        to: [to],
        subject: `Factura ${invoiceNumber}: ya existe`,
        text: texto,
        ...(Object.keys(headers).length ? { headers } : {}),
      }),
    });

    const resendResult = await resendResponse.json().catch(() => ({}));
    if (!resendResponse.ok) {
      console.error('Resend rechazó el aviso de factura duplicada:', resendResult);
      return res.status(502).json({ success: false, error: 'Resend no pudo enviar el aviso.' });
    }

    return res.status(200).json({ success: true, emailId: resendResult.id || null });
  } catch (error) {
    console.error('Error enviando aviso de factura duplicada:', error);
    return res.status(500).json({ success: false, error: 'Error interno al enviar el aviso.' });
  }
}
