import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable(
  "rooms",
  {
    code: text("code").primaryKey(),
    owner: text("owner").notNull(),
    host: text("host").notNull(),
    guest: text("guest"),
    mode: text("mode"),
    offer: text("offer"),
    answer: text("answer"),
    expires: integer("expires").notNull(),
  },
  (t) => [index("rooms_expiry").on(t.expires)],
);
