import { build } from './build';

export function test(value: string, pattern: string | RegExp): boolean {
  const re = typeof pattern === 'string' ? build(pattern) : pattern;
  // Global/sticky regexes keep state in lastIndex between calls, which makes
  // repeated test() calls flip between true and false. Always start fresh.
  re.lastIndex = 0;
  const result = re.test(value);
  re.lastIndex = 0;
  return result;
}
