let enqueueLogoRateLimited = async (fn) => fn();
export function setEnqueueLogoRateLimited(fn) {
    enqueueLogoRateLimited = fn;
}
export function enqueueLogoRateLimitedTask(fn) {
    return enqueueLogoRateLimited(fn);
}
