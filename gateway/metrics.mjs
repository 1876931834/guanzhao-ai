import { StringDecoder } from 'node:string_decoder';
import { Transform } from 'node:stream';

const shift = 8 * 3_600_000;
export const activityInterval = 15_000;
export const metricDay = (time = Date.now()) => new Date(time + shift).toISOString().slice(0, 10);

export function measureUsage(streaming) {
  const decoder = new StringDecoder('utf8');
  const limit = 1024 * 1024;
  let usage;
  let pending = '';
  let lines = '';
  let discarded = false;
  let oversizedLine = false;
  function consume(text) {
    let value;
    try { value = JSON.parse(text)?.usage; } catch { return; }
    const valid = count => Number.isSafeInteger(count) && count >= 0 && count <= 1_000_000_000;
    const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = value ?? {};
    if (valid(total) || (valid(input) && valid(output))) {
      usage = { input: valid(input) ? input : 0, output: valid(output) ? output : 0,
        total: valid(total) ? total : input + output };
    }
  }
  function line(value) {
    if (value.endsWith('\r')) value = value.slice(0, -1);
    if (value === '') {
      if (!discarded && lines) consume(lines);
      lines = '';
      discarded = false;
    } else if (!discarded && value.startsWith('data:')) {
      if (lines.length + value.length > limit) { discarded = true; return; }
      lines += value.slice(5).replace(/^ /, '') + '\n';
    }
  }
  function append(text) {
    if (!streaming) {
      if (discarded) return;
      pending += text;
      if (pending.length > limit) { discarded = true; pending = ''; }
      return;
    }
    const fragments = text.split('\n');
    for (const fragment of fragments.slice(0, -1)) {
      if (!oversizedLine && pending.length + fragment.length <= limit) line(pending + fragment);
      else discarded = true;
      pending = '';
      oversizedLine = false;
    }
    if (!oversizedLine) {
      pending += fragments.at(-1);
      if (pending.length > limit) { oversizedLine = true; pending = ''; }
    }
  }
  const tap = new Transform({
    transform(chunk, _encoding, done) {
      append(decoder.write(chunk));
      done(null, chunk);
    },
    flush(done) {
      append(decoder.end());
      if (streaming) {
        if (pending && !oversizedLine) line(pending);
        line('');
      } else if (!discarded) consume(pending);
      done();
    },
  });
  return { tap, result: () => usage };
}
