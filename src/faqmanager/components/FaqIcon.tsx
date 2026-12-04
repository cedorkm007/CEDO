// The small pictures a topic can have. The database stores only the name; the scholar chat (Phase 2) uses this same list.
import { Award, Bell, BookMarked, Calendar, ClipboardList, FileText, GraduationCap, HandCoins, HeartHandshake, HelpCircle, Info, KeyRound, Lightbulb, MessageSquareWarning, PencilLine, RotateCw, Scale, ShieldAlert, UserX, Users, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  HelpCircle, RotateCw, Lightbulb, BookMarked, Calendar, FileText, KeyRound, MessageSquareWarning, Scale, UserX,
  PencilLine, ShieldAlert, HeartHandshake, HandCoins, GraduationCap, Award, Users, Info, ClipboardList, Bell,
};

export function FaqIcon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const Icon = ICONS[name] ?? HelpCircle;
  return <Icon size={size} className={className} aria-hidden />;
}
