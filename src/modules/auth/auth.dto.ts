import type { AccountType, User } from './user.model.js';

export interface UserDto {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  accountType: AccountType;
  emailVerified: boolean;
  createdAt: string;
}

export function toUserDto(
  user: Pick<User, '_id' | 'email' | 'firstName' | 'lastName' | 'accountType' | 'createdAt'> & { emailVerifiedAt?: Date | null },
): UserDto {
  return {
    id: user._id.toString(),
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    accountType: user.accountType,
    emailVerified: Boolean(user.emailVerifiedAt),
    createdAt: new Date(user.createdAt).toISOString(),
  };
}
