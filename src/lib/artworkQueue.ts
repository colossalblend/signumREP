type Task = { start: () => Promise<void>; background: boolean };
const waiting = new Set<Task>();
let active = 0;
let priorityRequests = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function run(task: Task) {
  waiting.delete(task);
  active++;
  void task.start().catch(error => console.warn("catalog artwork", error)).finally(() => {
    active--;
    pump();
  });
}

function pump() {
  for (const task of waiting) {
    if (active >= 5) return;
    if (!task.background) run(task);
  }
  if (!waiting.size || active || priorityRequests || timer !== undefined) return;
  timer = setTimeout(() => {
    timer = undefined;
    const next = waiting.values().next().value;
    if (next && !priorityRequests && !active) run(next);
  }, 160);
}

export function holdArtworkPrefetch() {
  priorityRequests++;
  return () => { priorityRequests--; pump(); };
}

export function queueArtwork(start: () => Promise<void>, background: boolean) {
  const task = { start, background };
  waiting.add(task);
  pump();
  return {
    setBackground(value: boolean) {
      if (!waiting.has(task) || task.background === value) return;
      task.background = value;
      pump();
    },
    cancel() {
      waiting.delete(task);
      if (!waiting.size && timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
  };
}
