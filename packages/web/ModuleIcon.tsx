import {
  Activity,
  Building2,
  Bell,
  FolderKanban,
  Grid2X2,
  Library,
  ListTodo,
  MessageSquare,
  Stamp,
  Store,
  Users,
  Wallet,
} from "lucide-react";
/** Icon vocabulary, independent of installed module ids. Unknown icons use a stable fallback. */
const icons: Record<string, typeof Grid2X2> = {
  Activity,
  Building2,
  Bell,
  FolderKanban,
  Grid2X2,
  Library,
  ListTodo,
  MessageSquare,
  Stamp,
  Store,
  Users,
  Wallet,
};
export const moduleIcon = (name: string) => icons[name] || Grid2X2;
