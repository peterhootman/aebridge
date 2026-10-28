export async function main(argv: string[]): Promise<number> {
  process.stdout.write(`aeb ${process.env.AEB_VERSION ?? "dev"}: ${argv.length} arg(s)\n`);
  return 0;
}
