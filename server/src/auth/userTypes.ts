// 用户角色：首版仅区分 admin 与 member，后续可扩展更多角色。
export type UserRole = "admin" | "member";

// 服务器端持久化的用户记录（包含敏感字段 passwordHash，不应直接返回给前端）。
export type StoredUser = {
  username: string;
  role: UserRole;
  passwordHash: string;
  workspaces: string[];
};

// 创建用户时的输入结构（password 为明文，仅用于创建时计算 hash）。
export type CreateUserInput = {
  username: string;
  password: string;
  role: UserRole;
};

// 给客户端或管理界面返回的“脱敏”用户信息。
export type PublicUser = Omit<StoredUser, "passwordHash">;

