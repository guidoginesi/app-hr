import { NextRequest, NextResponse } from 'next/server';
import { rechazoMiDia } from '@/lib/integracionMiDia';
import { novedadesDePersona } from '@/lib/novedadesMiDia';

export const dynamic = 'force-dynamic';

/**
 * Novedades de RRHH de una persona, para Mi día.
 *
 * GET /api/integrations/mi-dia/novedades?email=persona@pow.la[&dias=30]
 *
 * Sólo lectura. Devuelve las novedades vigentes de la persona (las generales
 * que le llegaron y los avisos personales), con su estado de lectura y si le
 * piden algo. La misma fuente que la campana del portal. Mi día no guarda nada:
 * consulta cada vez. Los tipos y qué acción pide cada uno: /tipos.
 *
 * `dias` (1–90, por defecto 30): hasta qué antigüedad.
 *
 * Cada novedad trae `accion` (qué le pide a la persona, o null si es
 * informativa) y `pendiente`: pide algo y todavía no está hecho. Para los avisos
 * automáticos eso se verifica contra la app (si la licencia ya se aprobó, el
 * aviso deja de estar pendiente aunque nadie lo haya abierto).
 */
const VERSION = 1;
const MAIL_POW = /^[^@\s]+@pow\.la$/i;

export async function GET(req: NextRequest) {
  const rechazo = rechazoMiDia(req);
  if (rechazo) return rechazo;

  const sp = new URL(req.url).searchParams;
  const email = (sp.get('email') ?? '').trim();
  if (!MAIL_POW.test(email)) {
    return NextResponse.json({ error: 'email tiene que ser un mail de Pow (@pow.la)' }, { status: 400 });
  }
  const diasRaw = sp.get('dias');
  const dias = diasRaw === null ? 30 : Number(diasRaw);
  if (!Number.isInteger(dias) || dias < 1 || dias > 90) {
    return NextResponse.json({ error: 'dias tiene que ser un entero entre 1 y 90' }, { status: 400 });
  }

  const r = await novedadesDePersona(email, dias);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });

  return NextResponse.json(
    {
      version: VERSION,
      generado: new Date().toISOString(),
      persona: r.persona,
      dias,
      pendientes: r.novedades.filter((n) => n.pendiente).length,
      no_leidas: r.novedades.filter((n) => !n.leida).length,
      novedades: r.novedades,
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
