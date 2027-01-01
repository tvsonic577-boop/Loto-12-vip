import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const BET_AMOUNT = 10.00;

const PAYMENT_ID_PATTERN = /^[0-9]{1,20}$/;
const MOCK_ID_PATTERN = /^mock_[a-zA-Z0-9_]{1,40}$/;
const BET_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface MockPaymentRecord {
  status: 'pending' | 'approved';
  createdAt: number;
}

const mockPayments = new Map<string, MockPaymentRecord>();

function getAccessToken(): string {
  return (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();
}

function pruneMockPayments() {
  if (mockPayments.size <= 500) return;
  const entries = Array.from(mockPayments.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt);
  for (let i = 0; i < 100 && i < entries.length; i++) {
    mockPayments.delete(entries[i][0]);
  }
}

app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    paymentMode: getAccessToken() ? 'mercadopago' : 'mock',
    betAmount: BET_AMOUNT,
  });
});

// Create PIX payment (always enforces server-side BET_AMOUNT)
app.post('/api/create-payment', async (req: Request, res: Response) => {
  try {
    const rawDescription = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const safeDescription = (rawDescription || 'Aposta Loto 12 VIP').slice(0, 120);

    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const payerEmail = EMAIL_PATTERN.test(rawEmail) ? rawEmail : 'cliente@loto12vip.com.br';

    const rawBetId = typeof req.body?.betId === 'string' ? req.body.betId.trim() : '';
    if (rawBetId && !BET_ID_PATTERN.test(rawBetId)) {
      res.status(400).json({ error: 'Identificador da aposta inválido.' });
      return;
    }

    const token = getAccessToken();

    if (!token) {
      pruneMockPayments();
      const mockId = `mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      mockPayments.set(mockId, { status: 'pending', createdAt: Date.now() });

      const qrCodePayload = `00020126580014BR.GOV.BCB.PIX0136${mockId}520400005303986540510.005802BR5911LOTO 12 VIP6009SAO PAULO62070503***6304MOCK`;

      res.json({
        id: mockId,
        status: 'pending',
        qr_code: qrCodePayload,
        qr_code_base64: '',
        amount: BET_AMOUNT,
        isMock: true,
      });
      return;
    }

    const idempotencyKey = rawBetId
      ? `loto12-${rawBetId}-${crypto.randomUUID()}`
      : crypto.randomUUID();

    const mpPayload: Record<string, unknown> = {
      transaction_amount: BET_AMOUNT,
      description: safeDescription,
      payment_method_id: 'pix',
      payer: {
        email: payerEmail,
      },
    };

    if (rawBetId) {
      mpPayload.external_reference = rawBetId;
    }

    const mpResponse = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(mpPayload),
    });

    if (!mpResponse.ok) {
      const errorBody = await mpResponse.text().catch(() => '');
      console.error(`Mercado Pago create-payment failed with HTTP ${mpResponse.status}`, errorBody.slice(0, 300));
      res.status(502).json({
        error: 'Não foi possível gerar o PIX no Mercado Pago. Tente novamente em instantes.',
      });
      return;
    }

    const data: any = await mpResponse.json();
    const txData = data?.point_of_interaction?.transaction_data;

    res.json({
      id: String(data?.id ?? ''),
      status: String(data?.status ?? 'pending'),
      qr_code: String(txData?.qr_code ?? ''),
      qr_code_base64: String(txData?.qr_code_base64 ?? ''),
      ticket_url: typeof txData?.ticket_url === 'string' ? txData.ticket_url : '',
      amount: BET_AMOUNT,
      isMock: false,
    });
  } catch (err) {
    console.error('Error in /api/create-payment:', err instanceof Error ? err.message : 'unknown error');
    res.status(500).json({ error: 'Erro interno ao gerar pagamento PIX.' });
  }
});

// Check PIX payment status
app.get('/api/payment-status/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const isMock = MOCK_ID_PATTERN.test(id);
    const isReal = PAYMENT_ID_PATTERN.test(id);

    if (!isMock && !isReal) {
      res.status(400).json({ error: 'Identificador de pagamento inválido.' });
      return;
    }

    if (isMock) {
      const record = mockPayments.get(id);
      res.json({
        id,
        status: record?.status ?? 'pending',
        isMock: true,
      });
      return;
    }

    const token = getAccessToken();
    if (!token) {
      res.status(503).json({ error: 'Gateway de pagamento não configurado.' });
      return;
    }

    const mpResponse = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!mpResponse.ok) {
      console.error(`Mercado Pago payment-status failed with HTTP ${mpResponse.status}`);
      res.status(mpResponse.status === 404 ? 404 : 502).json({
        error: 'Não foi possível consultar o status do pagamento.',
      });
      return;
    }

    const data: any = await mpResponse.json();
    res.json({
      id: String(data?.id ?? id),
      status: String(data?.status ?? 'pending'),
      status_detail: typeof data?.status_detail === 'string' ? data.status_detail : '',
      transaction_amount: Number(data?.transaction_amount ?? BET_AMOUNT),
      isMock: false,
    });
  } catch (err) {
    console.error('Error in /api/payment-status:', err instanceof Error ? err.message : 'unknown error');
    res.status(500).json({ error: 'Erro interno ao consultar status do pagamento.' });
  }
});

// Mock-only payment simulation (never allowed when real token is configured or for real IDs)
app.post('/api/simulate-payment-success/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const token = getAccessToken();

  if (token || !MOCK_ID_PATTERN.test(id)) {
    res.status(400).json({ error: 'Simulação disponível apenas em modo de teste.' });
    return;
  }

  mockPayments.set(id, { status: 'approved', createdAt: Date.now() });
  res.json({ id, status: 'approved', isMock: true });
});

// Unknown API routes
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Rota de API não encontrada.' });
});

// JSON/error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Server error:', err?.message || 'unknown error');
  res.status(500).json({ error: 'Erro interno do servidor.' });
});

async function startServer() {
  const runningBuiltBundle =
    typeof __filename === 'string' && __filename.endsWith('.cjs');
  const isProd = process.env.NODE_ENV === 'production' || runningBuiltBundle;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const cwdDist = path.join(process.cwd(), 'dist');
    const distDir = fs.existsSync(path.join(cwdDist, 'index.html'))
      ? cwdDist
      : __dirname;
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Loto 12 VIP server listening on port ${PORT} (mode: ${isProd ? 'production' : 'development'}, payment: ${getAccessToken() ? 'mercadopago' : 'mock'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
