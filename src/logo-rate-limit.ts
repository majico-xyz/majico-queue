let enqueueLogoRateLimited = async <T>(fn: () => Promise<T>): Promise<T> =>
  fn();

export function setEnqueueLogoRateLimited(
  fn: <T>(task: () => Promise<T>) => Promise<T>
): void {
  enqueueLogoRateLimited = fn;
}

export function enqueueLogoRateLimitedTask<T>(
  fn: () => Promise<T>
): Promise<T> {
  return enqueueLogoRateLimited(fn);
}
