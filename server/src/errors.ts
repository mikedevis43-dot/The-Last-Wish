export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const bad = (code: string, msg: string) => new AppError(400, code, msg);
export const notFound = (msg = 'Not found.') => new AppError(404, 'not_found', msg);
export const forbidden = (msg = 'Not allowed.') => new AppError(403, 'forbidden', msg);
export const conflict = (code: string, msg: string) => new AppError(409, code, msg);
export const unauthorized = (msg = 'Please sign in.') => new AppError(401, 'unauthorized', msg);
