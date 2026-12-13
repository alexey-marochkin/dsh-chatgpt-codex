// Выполняет локальные синхронные пробы. В отчёт попадают только имена контрактов, не данные исключений.
export function checkContracts(checks) {
  const failed = [], limited = [], pending = [];
  for (const { id, optional, probe } of checks) {
    let result;
    try { result = probe(); } catch { result = false; }
    if (result === undefined) pending.push(id);
    else if (result !== true) (optional ? limited : failed).push(id);
  }
  const status = failed.length ? 'update' : limited.length ? 'limited' : pending.length ? 'pending' : 'compatible';
  return { status, failed, limited, pending };
}
