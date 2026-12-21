import { NextRequest, NextResponse } from 'next/server';
import { rechazoMiDia } from '@/lib/integracionMiDia';
import { CATALOGO } from '@/lib/novedadesMiDia';

export const dynamic = 'force-dynamic';

/**
 * GET /api/integrations/mi-dia/tipos
 *
 * Los tipos de novedad que manda la app de RRHH, con qué acción pide cada uno
 * (null = informativa) y si hoy también sale por el chat de Pow. Mi día lo usa
 * para repartir entre la fila de pendientes y el bloque de avisos.
 */
export async function GET(req: NextRequest) {
  const rechazo = rechazoMiDia(req);
  if (rechazo) return rechazo;
  return NextResponse.json({ version: 1, tipos: CATALOGO });
}
