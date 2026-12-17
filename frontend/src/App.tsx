import { Snowflake } from 'lucide-react';

export function App() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-xl w-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center shadow-xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
          <Snowflake className="h-6 w-6" />
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-white">
          QueueMitra
        </h1>
        <p className="mt-3 text-sm text-slate-300">
          Winter-Aware Public Service Queue Management Platform
        </p>
      </div>
    </main>
  );
}

export default App;
