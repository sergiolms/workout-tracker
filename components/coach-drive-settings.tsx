'use client';
import { Button } from '@/components/ui/button';
import type { CoachDriveController } from '@/hooks/use-coach-drive';

export function CoachDriveSettings({ controller: c }: { controller: CoachDriveController }) {
  return (
    <section className="mt-4 rounded-2xl border border-border bg-card p-5" aria-labelledby="coach-drive-title">
      <h2 id="coach-drive-title" className="font-bold">Coach · Google Drive</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Exporta tu plan, entrenamientos, series, cardio y medidas a un archivo privado
        de tu Drive para analizar tu progreso. No incluye fotos, credenciales ni datos del gimnasio virtual.
      </p>
      <output className="mt-3 block text-sm">
        {c.busy ? 'Conectando o sincronizando…' : !c.enabled ? 'Desactivado' : !c.connected ? 'Activado · pendiente de reconectar Google Drive' : !c.ready ? 'Esperando a Firebase' : 'Activado · sincronización automática'}
      </output>
      <p className="mt-1 text-xs text-muted-foreground">
        Se actualiza tras los cambios confirmados mientras la app está abierta.
        Google puede requerir que reconectes al recargar o caducar el permiso.
      </p>
      {c.lastSync ? <p className="mt-2 text-sm">Última copia: {new Date(c.lastSync).toLocaleString('es-ES')}</p> : null}
      {c.error ? <p role="alert" className="mt-2 text-sm text-destructive">{c.error}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {!c.connected ? <Button disabled={c.busy} onClick={() => void c.connect()}>{c.enabled ? 'Reconectar Google Drive' : 'Activar y conectar'}</Button> : null}
        {c.enabled ? <Button variant="outline" disabled={!c.connected || !c.ready || c.busy} onClick={() => void c.syncNow()}>Sincronizar ahora</Button> : null}
        {c.enabled ? <Button variant="ghost" onClick={c.disable}>Desactivar</Button> : null}
      </div>
      {c.fileId ? <a className="mt-3 block text-sm underline" href={'https://drive.google.com/open?id=' + encodeURIComponent(c.fileId)} target="_blank" rel="noreferrer">Abrir zero-to-hero-coach.json en Drive</a> : null}
      <p className="mt-3 text-xs text-muted-foreground">
        Desactivar detiene nuevas copias; el archivo existente permanece en Drive hasta que lo elimines.
      </p>
    </section>
  );
}
