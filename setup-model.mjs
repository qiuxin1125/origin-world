import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const directory = fileURLToPath(new URL('./.runtime/', import.meta.url));
const target = join(directory, 'qwen.gguf');
const partial = target + '.part';
const expected = '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597';
const url =
  'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf';

async function verify(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === expected;
}
await mkdir(directory, { recursive: true });
if (existsSync(target)) {
  if (!(await verify(target)))
    throw Error('本地模型与预期校验值不同。请先备份并移走 .runtime/qwen.gguf。');
} else {
  console.log('正在下载 Qwen3 4B Instruct 2507（约 2.5 GB）');
  await new Promise((resolve, reject) => {
    const curl = spawn(
      'curl',
      ['--proto', '=https', '--fail', '--location', '--retry', '3', '--output', partial, url],
      { stdio: 'inherit' },
    );
    curl.once('error', reject);
    curl.once('exit', (code) =>
      code === 0 ? resolve() : reject(Error('下载中断。请检查网络后重试。')),
    );
  });
  if (!(await verify(partial))) {
    await rm(partial, { force: true });
    throw Error('模型文件校验失败，请重试。');
  }
  await rename(partial, target);
}
console.log('本机模型 SHA-256 校验通过，可启动源界。');
