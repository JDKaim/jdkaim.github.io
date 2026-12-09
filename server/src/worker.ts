// Runs the simulation off the main thread so the web server stays responsive.
import { parentPort, Worker } from 'node:worker_threads';
import { simulate, type SimOutput, type SimPlan } from './sim.js';

if (parentPort) {
  parentPort.on('message', (plan: SimPlan) => {
    try {
      parentPort!.postMessage({ ok: true, result: simulate(plan) });
    } catch (e: any) {
      parentPort!.postMessage({ ok: false, error: String(e?.stack ?? e) });
    }
  });
}

let worker: Worker | null = null;

/** Runs a simulation on a long-lived worker thread (one at a time). */
export function runSimulation(plan: SimPlan): Promise<SimOutput> {
  if (process.env.SIM_INLINE) return Promise.resolve(simulate(plan));
  worker ??= new Worker(new URL('./worker.js', import.meta.url));
  const w = worker;
  return new Promise((resolve, reject) => {
    const done = () => { w.off('message', onMsg); w.off('error', onErr); w.off('exit', onExit); };
    const onMsg = (m: any) => { done(); m.ok ? resolve(m.result) : reject(new Error(m.error)); };
    const onErr = (e: Error) => { done(); worker = null; reject(e); };
    // If the worker dies without an error event (e.g. out of memory), fail this run and start fresh next time.
    const onExit = (code: number) => { done(); worker = null; reject(new Error(`simulation worker exited (${code})`)); };
    w.once('message', onMsg);
    w.once('error', onErr);
    w.once('exit', onExit);
    w.postMessage(plan);
  });
}

/** Lets the process exit (CLI use). */
export function stopSimulationWorker() {
  worker?.terminate();
  worker = null;
}
