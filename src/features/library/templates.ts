import {
  CalendarCheck,
  ChartNoAxesColumn,
  FolderCheck,
  Globe,
  Mail,
  Newspaper,
  Sunrise,
  Utensils,
  type LucideIcon,
} from "lucide-react";
import type { TaskStart } from "@/features/scheduled/TaskDialog";

export interface TaskTemplate extends TaskStart {
  id: string;
  /** When it runs, in a few words. */
  when: string;
  icon: LucideIcon;
}

// The user fills in what stands in [brackets]. Prompts stay English, as on the home screen.
export const TEMPLATES: TaskTemplate[] = [
  {
    id: "briefing",
    name: "Morning briefing",
    when: "Weekdays at 08:00",
    icon: Sunrise,
    schedule: { frequency: "weekdays", time: "08:00" },
    prompt:
      "Write a short briefing for my day. Look at my calendar, messages and tasks with the connected tools, and say plainly which of them you couldn't reach. List today's appointments, what needs an answer, and the three things to do first. Only read, don't change anything.",
  },
  {
    id: "inbox",
    name: "Sort the inbox",
    when: "Weekdays at 08:30",
    icon: Mail,
    schedule: { frequency: "weekdays", time: "08:30" },
    prompt:
      "Go through the mail that arrived since yesterday morning, with the connected mail tool. Group it: needs an answer today, can wait, only for information. Give one line per message and a draft for each urgent answer. Don't send, move or delete anything.",
  },
  {
    id: "news",
    name: "News on a topic",
    when: "Every day at 09:00",
    icon: Newspaper,
    schedule: { frequency: "daily", time: "09:00" },
    prompt:
      "Search the web for news from the last 24 hours about [topic]. Give the five most important stories, each in two sentences with a link to its source. Leave out rumours and repeats. If nothing important happened, say so in one line.",
  },
  {
    id: "review",
    name: "Week in review",
    when: "Fridays at 16:00",
    icon: CalendarCheck,
    schedule: { frequency: "weekly", weekday: 5, time: "16:00" },
    prompt:
      "Sum up my week from my calendar, tasks and the shared folders: what got done, what is still open, and what comes next week. End with the one thing to start on Monday. Say which sources you couldn't reach.",
  },
  {
    id: "page",
    name: "Watch a web page",
    when: "Every day at 12:00",
    icon: Globe,
    schedule: { frequency: "daily", time: "12:00" },
    prompt:
      "Open [address] and tell me what it says today about [what to look for, such as a price or a date]. Quote the exact value. If the page can't be read, say so and don't guess.",
  },
  {
    id: "folder",
    name: "What's new in a folder",
    when: "Mondays at 09:00",
    icon: FolderCheck,
    schedule: { frequency: "weekly", weekday: 1, time: "09:00" },
    prompt:
      "Look through the shared folder and list what was added or changed in the last seven days, with one line on what each file is about. Don't move, rename or delete anything.",
  },
  {
    id: "meals",
    name: "Meals for the week",
    when: "Sundays at 10:00",
    icon: Utensils,
    schedule: { frequency: "weekly", weekday: 0, time: "10:00" },
    prompt:
      "Plan seven dinners for [number] people. We don't eat [foods]. Keep weekdays under 40 minutes and use things in season. End with one shopping list, grouped as in a shop.",
  },
  {
    id: "month",
    name: "The month in numbers",
    when: "Monthly on the 1st at 09:00",
    icon: ChartNoAxesColumn,
    schedule: { frequency: "monthly", dayOfMonth: 1, time: "09:00" },
    prompt:
      "Read the files in the shared folder for last month and make a short report as an artifact: the key numbers, how they changed from the month before, and what stands out. Say which file each number comes from.",
  },
];
