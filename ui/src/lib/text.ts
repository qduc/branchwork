/** "1 file", "3 files". Pass the plural form when it isn't the noun plus "s". */
export function plural(count: number, noun: string, many = `${noun}s`) {
  return `${count} ${count === 1 ? noun : many}`;
}
