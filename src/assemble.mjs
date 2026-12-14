// 拼上下文的总装。每个器官用 bus.provide 登记一段话：
//   order：排第几（小的在前）；prio：超预算时谁先被剪（小的先剪）；max：这一段最多几个字；when(job)：哪些场合才交。
// 总字数超过 budget 时从 prio 最小的段开始整段拿掉；拿掉了哪些记在 job.ctxDropped。
// 以后加器官，只要在器官里登记一段，不用改别处。
export function assemble(providers, job, {budget = 1800, q = ''} = {}) {
  const parts = [];
  for (const p of providers) {
    try {
      if (p.when && !p.when(job)) continue;
      let t = p.fn(job, q); if (!t) continue; t = String(t);
      if (p.max && t.length > p.max) t = t.slice(0, p.max - 1) + '…';
      parts.push({...p, t});
    } catch {}
  }
  let len = parts.reduce((n, p) => n + p.t.length + 1, 0); const dropped = [];
  for (const p of [...parts].sort((a, b) => a.prio - b.prio)) { if (len <= budget) break; len -= p.t.length + 1; p.drop = true; dropped.push(p.name); }
  job.ctxDropped = dropped;
  return parts.filter(p => !p.drop).sort((a, b) => a.order - b.order).map(p => p.t).join('\n');
}
