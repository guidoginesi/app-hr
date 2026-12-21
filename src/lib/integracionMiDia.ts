import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Credencial de servicio de Mi día: header `x-midia-key` contra
 * MI_DIA_INTEGRATION_KEY. Es un secreto propio (no el del Directorio ni el de
 * A&F), así se rota o revoca por separado. Si la variable falta, las rutas
 * quedan cerradas (503).
 *
 * Devuelve la respuesta de error, o null si la llamada está autorizada.
 */
export function rechazoMiDia(req: NextRequest): NextResponse | null {
  const esperado = process.env.MI_DIA_INTEGRATION_KEY?.trim();
  if (!esperado) {
    console.error('[mi-dia] MI_DIA_INTEGRATION_KEY no está configurada: se rechaza la llamada.');
    return NextResponse.json({ error: 'Integración no configurada' }, { status: 503 });
  }
  const recibido = Buffer.from(req.headers.get('x-midia-key') ?? '');
  const clave = Buffer.from(esperado);
  if (recibido.length !== clave.length || !timingSafeEqual(recibido, clave)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}
