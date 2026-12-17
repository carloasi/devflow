import type { RunVariable } from './runVariables'

// Tabela de variáveis do run (quem gravou, quem usou, o valor) — usada tanto
// no painel embutido do Runner quanto no modal de fim de run
// (RunVariablesDialog). Um componente só, pra não divergir das duas vezes.

export function RunVariablesTable({ variables }: { variables: RunVariable[] }) {
  if (variables.length === 0) {
    return <p className="text-[11px] text-pm-text-muted">No variables used or set in this run.</p>
  }

  return (
    <table className="w-full text-[11px]">
      <thead className="text-pm-text-muted">
        <tr>
          <th className="text-left font-normal pb-1">Variable</th>
          <th className="text-left font-normal pb-1">Value set in the run</th>
          <th className="text-left font-normal pb-1">Set by</th>
          <th className="text-left font-normal pb-1">Used by</th>
        </tr>
      </thead>
      <tbody>
        {variables.map(v => (
          <tr key={v.key} className="border-t border-pm-border/40 align-top">
            <td className="py-1 pr-2 font-mono text-pm-text">{v.key}</td>
            <td className="py-1 pr-2 font-mono text-pm-text-secondary max-w-[180px] truncate" title={v.value}>
              {v.removed ? <span className="text-pm-text-muted">removed</span> : v.value ?? <span className="text-pm-text-muted">—</span>}
            </td>
            <td className="py-1 pr-2">
              {v.setBy ? (
                <span className="text-pm-text-secondary">{v.setBy}{v.setCount > 1 ? ` (×${v.setCount})` : ''}</span>
              ) : v.fromData ? (
                <span
                  title="A column of the data file: each case uses the value of its row"
                  className="rounded bg-violet-500/15 px-1.5 py-px text-[10px] font-semibold text-violet-300"
                >
                  from data file
                </span>
              ) : (
                <span
                  title="No step of this run sets it: the value comes from the environment — it may be left over from an earlier run"
                  className="rounded bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold text-amber-400"
                >
                  from environment
                </span>
              )}
            </td>
            <td className="py-1 text-pm-text-muted">{v.usedBy.length ? v.usedBy.join(', ') : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
