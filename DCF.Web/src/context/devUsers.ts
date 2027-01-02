export interface DevUser {
  sub: string;
  displayName: string;
  email: string;
}

export const DEV_USERS = [
  { sub: 'dev|alice', displayName: 'Alice', email: 'alice@dev.local' },
  { sub: 'dev|bob', displayName: 'Bob', email: 'bob@dev.local' },
  { sub: 'dev|charlie', displayName: 'Charlie', email: 'charlie@dev.local' },
  { sub : 'dev|dave', displayName: 'Dave', email: 'dave@dev.local' },
  { sub : 'dev|neil', displayName: 'Neil', email: 'neil@dev.local' },
  { sub : 'dev|olivia', displayName: 'Olivia', email: 'olivia@dev.local' },
  { sub : 'dev|peggy', displayName: 'Peggy', email: 'peggy@dev.local' },
  { sub : 'dev|trent', displayName: 'Trent', email: 'trent@dev.local' },
  { sub : 'dev|victor', displayName: 'Victor', email: 'victor@dev.local' },
  { sub : 'dev|wendy', displayName: 'Wendy', email: 'wendy@dev.local' }
];
