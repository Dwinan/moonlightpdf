export async function runQpdf(input: Uint8Array, args: string[]): Promise<Uint8Array> {
  const mod = await import('@neslinesli93/qpdf-wasm');
  const createModule = ((mod as any).default?.default ?? (mod as any).default ?? mod) as (opts: Record<string, any>) => Promise<any>;
  const { default: wasmUrl } = await import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url');

  const stderr: string[] = [];
  const qpdf = await createModule({
    locateFile: (path: string) => (path.endsWith('.wasm') ? wasmUrl : path),
    noInitialRun: true,
    print: () => {},
    printErr: (line: string) => {
      if (line) stderr.push(line);
    },
  });

  const inputPath = '/input.pdf';
  const outputPath = '/output.pdf';
  qpdf.FS.writeFile(inputPath, input);

  let exitStatus = 0;
  try {
    const ret = qpdf.callMain(args);
    if (typeof ret === 'number') exitStatus = ret;
  } catch (err: any) {
    if (err?.name === 'ExitStatus' && typeof err.status === 'number') {
      exitStatus = err.status;
    } else {
      try { qpdf.FS.unlink(inputPath); } catch {}
      try { qpdf.FS.unlink(outputPath); } catch {}
      throw err;
    }
  }

  try {
    const hasOutput = qpdf.FS.analyzePath?.(outputPath)?.exists ?? true;
    // QPDF exit code 0 = success, 3 = success with warnings
    if ((exitStatus !== 0 && exitStatus !== 3) || !hasOutput) {
      throw new Error(stderr.join('\n') || `qpdf failed with exit code ${exitStatus}`);
    }
    const raw = qpdf.FS.readFile(outputPath) as Uint8Array;
    if (!raw?.byteLength) {
      throw new Error(stderr.join('\n') || 'qpdf produced an empty output file');
    }
    // Copy out of Emscripten WASM heap before unlinking
    return new Uint8Array(raw);
  } finally {
    try { qpdf.FS.unlink(inputPath); } catch {}
    try { qpdf.FS.unlink(outputPath); } catch {}
  }
}
