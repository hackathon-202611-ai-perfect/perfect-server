// 비밀번호 해시: bcryptjs(순수 JS)로 해시·비교합니다. Docker 의 npm ci --ignore-scripts 에서도 동작합니다.
import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;

export const hashPassword = (pw: string): Promise<string> => bcrypt.hash(pw, SALT_ROUNDS);
export const comparePassword = (pw: string, hash: string): Promise<boolean> => bcrypt.compare(pw, hash);
