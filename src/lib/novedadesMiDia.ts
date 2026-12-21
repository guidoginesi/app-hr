// Novedades de RRHH para Mi día (la pantalla de trabajo por persona).
//
// Mi día no guarda nada: cada vez que se abre, le pide a esta app las novedades
// de la persona. Acá vive la traducción de lo que la app ya manda (mensajes del
// portal y avisos automáticos) a un formato estable para Mi día. La fuente es la
// misma que la campana del portal: messages + message_recipients.
import { getSupabaseServer } from '@/lib/supabaseServer';
import { getAppUrl } from '@/lib/email/layout';
import { getMessageBodyPlainText } from '@/lib/messageBody';
import { getMessageEmailOptions } from '@/lib/messageEmail';
import { buildRecipientVars, hasTemplateTokens, renderTemplate } from '@/lib/templateVars';
import { requiereFactura } from '@/lib/payrollInvoices';

/** Qué le pide la novedad a la persona. `null`: es sólo informativa. */
export type AccionNovedad =
  | 'confirmar_lectura'
  | 'responder_asistencia'
  | 'confirmar_recibo'
  | 'cargar_factura'
  | 'cargar_certificado'
  | 'aprobar'
  | 'responder_consulta';

export type TipoCatalogo = {
  categoria: string;
  descripcion: string;
  /** general: para todo Pow, un rol o un grupo. personal: sobre algo de la persona. */
  tipo: 'general' | 'personal';
  accion: AccionNovedad | null;
  /** Hoy, además de la app, también puede salir por el chat de Pow. */
  chat: boolean;
};

/**
 * Los tipos de novedad que la app manda hoy (relevado sobre lo publicado entre
 * sep y dic 2026). Mi día los usa para decidir qué va a la fila de pendientes
 * (los que tienen acción) y qué al bloque de avisos.
 */
export const CATALOGO: TipoCatalogo[] = [
  { categoria: 'comunicado', descripcion: 'Comunicado de People (todo Pow, un rol o un grupo): sueldos, aguinaldo, eventos, cumpleaños y aniversarios', tipo: 'general', accion: null, chat: true },
  { categoria: 'licencia', descripcion: 'Tu solicitud de licencia: enviada, aprobada por tu líder, aprobada, rechazada, cambio de fecha', tipo: 'personal', accion: null, chat: false },
  { categoria: 'licencia_a_aprobar', descripcion: 'Una licencia de tu equipo espera tu aprobación (líder o People)', tipo: 'personal', accion: 'aprobar', chat: false },
  { categoria: 'certificado_pendiente', descripcion: 'Falta tu certificado (médico o de examen) de una licencia', tipo: 'personal', accion: 'cargar_certificado', chat: false },
  { categoria: 'licencia_en_equipo', descripcion: 'Aviso al líder: alguien de su equipo está de licencia por enfermedad', tipo: 'personal', accion: null, chat: false },
  { categoria: 'dia_de_cumpleanos', descripcion: 'Tenés tu día de cumpleaños disponible', tipo: 'personal', accion: null, chat: false },
  { categoria: 'liquidacion', descripcion: 'Tu liquidación o tu recibo del mes ya está disponible, o fue actualizado', tipo: 'personal', accion: null, chat: false },
  { categoria: 'recibo_a_confirmar', descripcion: 'Confirmá la recepción de tu recibo de sueldo', tipo: 'personal', accion: 'confirmar_recibo', chat: false },
  { categoria: 'factura_pendiente', descripcion: 'Falta cargar tu factura del mes (monotributo)', tipo: 'personal', accion: 'cargar_factura', chat: false },
  { categoria: 'reintegro', descripcion: 'Novedades de tu reintegro: aprobado, validado, agendado, pagado, rechazado', tipo: 'personal', accion: null, chat: false },
  { categoria: 'reintegro_a_aprobar', descripcion: 'Un reintegro de tu equipo espera tu aprobación', tipo: 'personal', accion: 'aprobar', chat: false },
  { categoria: 'adelanto', descripcion: 'Novedades de tu adelanto de sueldo', tipo: 'personal', accion: null, chat: false },
  { categoria: 'adelanto_a_aprobar', descripcion: 'Un adelanto espera tu aprobación (líder o Administración)', tipo: 'personal', accion: 'aprobar', chat: false },
  { categoria: 'consulta', descripcion: 'Tu consulta a People: respondida, resuelta o cerrada', tipo: 'personal', accion: null, chat: false },
  { categoria: 'consulta_a_responder', descripcion: 'Una consulta de un colaborador espera respuesta (People o líder)', tipo: 'personal', accion: 'responder_consulta', chat: false },
  { categoria: 'capacitacion', descripcion: 'Novedades de una capacitación', tipo: 'personal', accion: null, chat: false },
  { categoria: 'reunion', descripcion: 'Invitación a una reunión (por ejemplo, una 1:1)', tipo: 'personal', accion: null, chat: false },
  { categoria: 'sistema', descripcion: 'Avisos internos de la app (por ejemplo, un envío programado que falló)', tipo: 'personal', accion: null, chat: false },
  { categoria: 'otro', descripcion: 'Cualquier otro aviso automático', tipo: 'personal', accion: null, chat: false },
];

const POR_CATEGORIA = new Map(CATALOGO.map((t) => [t.categoria, t]));

/**
 * Categoría de un aviso automático. Sale de la clave de deduplicación (que cada
 * aviso ya trae) y, para las licencias, del título: la clave es la misma para
 * todos los avisos de una solicitud.
 */
export function categoriaDeAviso(dedupeKey: string | null | undefined, titulo: string): string {
  const k = (dedupeKey ?? '').toLowerCase();
  const t = titulo.toLowerCase();
  if (k.startsWith('leave_request')) {
    // leave_request:<id>:<etapa>
    const etapa = k.split(':')[2] ?? '';
    if (etapa === 'cert_overdue') return 'certificado_pendiente';
    if (etapa === 'sick_leader_notified') return 'licencia_en_equipo';
    if (etapa === 'pending_leader' || etapa === 'pending_hr') return 'licencia_a_aprobar';
    return 'licencia';
  }
  if (k.startsWith('leave-')) return 'licencia';
  if (k.startsWith('birthday_leave')) return 'dia_de_cumpleanos';
  if (k.startsWith('payslip-reminder')) return 'recibo_a_confirmar';
  if (k.startsWith('payroll-sent') || k.startsWith('payslip-replaced')) return 'liquidacion';
  if (k.startsWith('factura-pendiente')) return 'factura_pendiente';
  if (k.startsWith('reintegro-nuevo')) return 'reintegro_a_aprobar';
  if (k.startsWith('reintegro')) return 'reintegro';
  if (k.startsWith('advance-new') || k.startsWith('advance-admin')) return 'adelanto_a_aprobar';
  if (k.startsWith('advance')) return 'adelanto';
  if (k.startsWith('inquiry-new') || k.startsWith('inquiry-shared')) return 'consulta_a_responder';
  if (k.startsWith('inquiry')) return 'consulta';
  if (k.startsWith('training')) return 'capacitacion';
  if (k.startsWith('schedule-error')) return 'sistema';
  if (!k && t.includes('invitación')) return 'reunion';
  return 'otro';
}

export type NovedadMiDia = {
  id: string;
  tipo: 'general' | 'personal';
  categoria: string;
  titulo: string;
  texto: string;
  fecha: string;
  publicado_por: string;
  link: string;
  prioridad: 'info' | 'warning' | 'critical';
  accion: AccionNovedad | null;
  /**
   * Si lo que pedía ya está hecho en la app (la licencia se aprobó, la factura
   * se cargó). null: no se puede saber desde acá; vale `confirmada`.
   */
  resuelta: boolean | null;
  /** Pide algo y todavía no está hecho: va a la fila de pendientes. */
  pendiente: boolean;
  leida: boolean;
  leida_at: string | null;
  confirmada: boolean;
  confirmada_at: string | null;
};

const TEXTO_CORTO = 280;

function textoCorto(body: string): string {
  const plano = getMessageBodyPlainText(body ?? '').replace(/\s+/g, ' ').trim();
  return plano.length > TEXTO_CORTO ? `${plano.slice(0, TEXTO_CORTO - 1).trimEnd()}…` : plano;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** Id de lo que trata el aviso (licencia, reintegro, liquidación…), sacado de su clave. */
function entidadDeAviso(dedupeKey: string | undefined): string | null {
  return dedupeKey?.match(UUID)?.[0] ?? null;
}

type Supabase = ReturnType<typeof getSupabaseServer>;

/**
 * Para los avisos que piden algo: ¿sigue pendiente en la app? El aviso queda en
 * la bandeja aunque la licencia ya se haya aprobado o la factura ya se haya
 * cargado, y sin esto la fila de pendientes de Mi día se llenaba de cosas
 * hechas (al probarlo, 22 «pendientes» de Guido eran casi todos ya resueltos).
 *
 * Devuelve, por clave de aviso, true si sigue pendiente y false si ya está.
 * Las claves que no figuran no se pudieron verificar.
 */
async function siguenPendientes(
  supabase: Supabase,
  avisos: { clave: string; categoria: string }[],
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const ids = (cat: string[]) =>
    [...new Set(avisos.filter((a) => cat.includes(a.categoria)).map((a) => entidadDeAviso(a.clave)).filter(Boolean))] as string[];

  const licencias = ids(['licencia_a_aprobar', 'certificado_pendiente']);
  const reintegros = ids(['reintegro_a_aprobar']);
  const liquidaciones = ids(['factura_pendiente', 'recibo_a_confirmar']);
  const adelantos = ids(['adelanto_a_aprobar']);
  const consultas = ids(['consulta_a_responder']);

  const [lic, rei, liq, ade, con] = await Promise.all([
    licencias.length
      ? supabase.from('leave_requests').select('id, status, certificate_path').in('id', licencias)
      : { data: [] },
    reintegros.length ? supabase.from('expense_reimbursements').select('id, status').in('id', reintegros) : { data: [] },
    liquidaciones.length
      ? supabase
          .from('payroll_settlements_with_details')
          .select('id, invoice_storage_path, total_a_facturar, acknowledged_at, requires_acknowledgement, period_status')
          .in('id', liquidaciones)
      : { data: [] },
    adelantos.length ? supabase.from('salary_advances').select('id, status').in('id', adelantos) : { data: [] },
    consultas.length ? supabase.from('employee_inquiries').select('id, status').in('id', consultas) : { data: [] },
  ]);

  const porId = <T extends { id: string }>(rows: T[] | null | undefined) => new Map((rows ?? []).map((r) => [r.id, r]));
  const L = porId(lic.data as { id: string; status: string; certificate_path: string | null }[]);
  const R = porId(rei.data as { id: string; status: string }[]);
  const S = porId(
    liq.data as {
      id: string;
      invoice_storage_path: string | null;
      total_a_facturar: number | null;
      acknowledged_at: string | null;
      requires_acknowledgement: boolean | null;
      period_status: string | null;
    }[],
  );
  const A = porId(ade.data as { id: string; status: string }[]);
  const C = porId(con.data as { id: string; status: string }[]);

  for (const { clave, categoria } of avisos) {
    const id = entidadDeAviso(clave);
    if (!id) continue;
    let pendiente: boolean | undefined;
    switch (categoria) {
      case 'licencia_a_aprobar': {
        const l = L.get(id);
        const etapa = clave.split(':')[2];
        if (l) pendiente = l.status === etapa;
        break;
      }
      case 'certificado_pendiente': {
        const l = L.get(id);
        if (l) pendiente = !l.certificate_path && !['cancelled', 'rejected'].includes(l.status);
        break;
      }
      case 'reintegro_a_aprobar': {
        const r = R.get(id);
        if (r) pendiente = r.status === 'requested';
        break;
      }
      case 'factura_pendiente': {
        const x = S.get(id);
        if (x) pendiente = !x.invoice_storage_path && requiereFactura(x.total_a_facturar) && x.period_status !== 'CLOSED';
        break;
      }
      case 'recibo_a_confirmar': {
        const x = S.get(id);
        if (x) pendiente = x.requires_acknowledgement !== false && !x.acknowledged_at;
        break;
      }
      case 'adelanto_a_aprobar': {
        const a = A.get(id);
        const etapa = clave.startsWith('advance-admin') ? 'pending_admin' : 'pending_hr';
        if (a) pendiente = a.status === etapa;
        break;
      }
      case 'consulta_a_responder': {
        const c = C.get(id);
        if (c) pendiente = ['nueva', 'en_curso'].includes(c.status);
        break;
      }
    }
    // La entidad ya no existe (se borró): no hay nada pendiente.
    out.set(clave, pendiente ?? false);
  }
  return out;
}

export type ResultadoNovedades =
  | { ok: true; persona: { email: string; nombre: string }; novedades: NovedadMiDia[] }
  | { ok: false; status: number; error: string };

/**
 * Novedades vigentes de una persona, de la más nueva a la más vieja.
 *
 * Vigente = publicada, no vencida, no descartada por la persona y de los
 * últimos `dias` días. Sin excepción para las que piden confirmar: al probarlo
 * aparecían comunicados de hace meses nunca confirmados (feriados que ya
 * pasaron, mensajes de prueba), que en Mi día serían pendientes falsos.
 */
export async function novedadesDePersona(email: string, dias: number): Promise<ResultadoNovedades> {
  const supabase = getSupabaseServer();
  const mail = email.trim().toLowerCase();

  const { data: emp, error: empError } = await supabase
    .from('employees')
    .select('id, user_id, first_name, last_name, work_email, status')
    .ilike('work_email', mail)
    .maybeSingle();
  if (empError) return { ok: false, status: 500, error: empError.message };
  if (!emp || !emp.user_id) return { ok: false, status: 404, error: 'No hay una persona activa con ese mail de Pow' };
  if (emp.status !== 'active') return { ok: false, status: 404, error: 'No hay una persona activa con ese mail de Pow' };

  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();
  const ahora = new Date();

  const { data: filas, error } = await supabase
    .from('message_recipients')
    .select(
      `id, delivered_at, read_at, confirmed_at, dismissed_at, rsvp_response, rsvp_at,
       messages ( id, type, title, body, priority, require_confirmation, created_by,
                  published_at, expires_at, metadata, status )`,
    )
    .eq('user_id', emp.user_id)
    .is('dismissed_at', null)
    .order('delivered_at', { ascending: false })
    .limit(300);
  if (error) return { ok: false, status: 500, error: error.message };

  type Fila = {
    id: string;
    delivered_at: string | null;
    read_at: string | null;
    confirmed_at: string | null;
    rsvp_response: string | null;
    rsvp_at: string | null;
    messages: {
      id: string;
      type: 'broadcast' | 'system';
      title: string;
      body: string;
      priority: 'info' | 'warning' | 'critical';
      require_confirmation: boolean;
      created_by: string | null;
      published_at: string | null;
      expires_at: string | null;
      metadata: Record<string, unknown> | null;
      status: string;
    } | null;
  };

  const vigentes = ((filas ?? []) as unknown as Fila[]).filter((f) => {
    const m = f.messages;
    if (!m || m.status !== 'published') return false;
    if (m.expires_at && new Date(m.expires_at) <= ahora) return false;
    const fecha = m.published_at ?? f.delivered_at ?? '';
    return fecha >= desde;
  });

  // Quién publicó cada comunicado (los avisos automáticos salen de People).
  const autores = [...new Set(vigentes.map((f) => f.messages!.created_by).filter(Boolean))] as string[];
  const { data: personas } = autores.length
    ? await supabase.from('employees').select('user_id, first_name, last_name').in('user_id', autores)
    : { data: [] };
  const nombreDe = new Map(
    (personas ?? []).map((p) => [p.user_id as string, `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim()]),
  );

  // Para las variables de plantilla ({{nombre}}): sólo nombre y apellido. El
  // DNI y el CUIL no salen de la app por esta vía.
  const vars = buildRecipientVars({ first_name: emp.first_name, last_name: emp.last_name, dni: '', cuil: '' });
  const appUrl = getAppUrl();

  const avisosConAccion = vigentes
    .filter((f) => f.messages!.type === 'system')
    .map((f) => {
      const clave = (f.messages!.metadata?.dedupe_key as string | undefined) ?? '';
      return { clave, categoria: categoriaDeAviso(clave, f.messages!.title) };
    })
    .filter((a) => a.clave && POR_CATEGORIA.get(a.categoria)?.accion);
  const pendientesReales = await siguenPendientes(supabase, avisosConAccion);

  const novedades: NovedadMiDia[] = vigentes.map((f) => {
    const m = f.messages!;
    const ctx = ((m.metadata?.template_context ?? {}) as Record<string, string>) ?? {};
    const conPlantilla = hasTemplateTokens(m.title, m.body);
    const titulo = conPlantilla ? renderTemplate(m.title, { ...vars, ...ctx }) : m.title;
    const body = conPlantilla ? renderTemplate(m.body, { ...vars, ...ctx }) : m.body;

    const general = m.type === 'broadcast';
    const categoria = general
      ? 'comunicado'
      : categoriaDeAviso(m.metadata?.dedupe_key as string | undefined, m.title);

    let accion: AccionNovedad | null = POR_CATEGORIA.get(categoria)?.accion ?? null;
    if (general) {
      const rsvp = getMessageEmailOptions(m.metadata).rsvp;
      if (m.require_confirmation) accion = 'confirmar_lectura';
      else if (rsvp) accion = 'responder_asistencia';
    }

    const deepLink = (m.metadata?.deep_link as string | undefined) ?? `/portal/messages/${m.id}`;
    const link = /^https?:\/\//.test(deepLink) ? deepLink : `${appUrl}${deepLink.startsWith('/') ? '' : '/'}${deepLink}`;

    // "Confirmada": confirmó la lectura o respondió la asistencia.
    const confirmadaAt = f.confirmed_at ?? (accion === 'responder_asistencia' ? f.rsvp_at : null);

    const clave = (m.metadata?.dedupe_key as string | undefined) ?? '';
    const resuelta = !general && accion && pendientesReales.has(clave) ? !pendientesReales.get(clave) : null;
    const pendiente = Boolean(accion) && !confirmadaAt && resuelta !== true;

    return {
      id: m.id,
      tipo: general ? 'general' : 'personal',
      categoria,
      titulo,
      texto: textoCorto(body),
      fecha: m.published_at ?? f.delivered_at ?? '',
      publicado_por: general ? nombreDe.get(m.created_by ?? '') || 'People' : 'People',
      link,
      prioridad: m.priority,
      accion,
      resuelta,
      pendiente,
      leida: Boolean(f.read_at),
      leida_at: f.read_at,
      confirmada: Boolean(confirmadaAt),
      confirmada_at: confirmadaAt,
    };
  });

  return {
    ok: true,
    persona: { email: emp.work_email as string, nombre: `${emp.first_name ?? ''} ${emp.last_name ?? ''}`.trim() },
    novedades,
  };
}
