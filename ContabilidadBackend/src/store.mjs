import { auth } from '@wix/essentials';
import { items } from '@wix/data';

const getItem = auth.elevate(items.get);
const insertItem = auth.elevate(items.insert);
const removeItem = auth.elevate(items.remove);
const queryItems = auth.elevate(items.query);

export const store = {
  get: (table, id) => getItem(table, id, { consistentRead: true }),
  insert: (table, row) => insertItem(table, row),
  remove: (table, id) => removeItem(table, id),
  async list(table, filter, sort, limit, offset = 0) {
    const page = await queryItems(table, { filter, sort, paging: { limit, offset } }, { consistentRead: true });
    return page.items;
  }
};
