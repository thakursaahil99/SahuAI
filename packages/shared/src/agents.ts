import { z } from "zod";
import { AGENT_TOOL_ICONS, type AgentToolName } from "./chat";

/** 🤖 Custom Sahu Agents (build prompt §14.8, Phase 16). */

export const AGENT_TOOL_NAMES = Object.keys(AGENT_TOOL_ICONS) as AgentToolName[];
export const MAX_AGENTS_PER_USER = 30;

export const agentInputSchema = z.object({
  name: z.string().trim().min(1, "Give your agent a name").max(60),
  emoji: z.string().trim().min(1).max(8).default("🤖"),
  description: z.string().trim().max(200).default(""),
  instructions: z.string().trim().min(10, "Write a few lines of instructions").max(4000, "Instructions can be up to 4000 characters"),
  tools: z.array(z.enum(AGENT_TOOL_NAMES as [AgentToolName, ...AgentToolName[]])).max(AGENT_TOOL_NAMES.length).default([]),
  starters: z.array(z.string().trim().min(1).max(200)).max(4).default([]),
  knowledgeBaseId: z.uuid().nullable().default(null),
});
export type AgentInput = z.input<typeof agentInputSchema>;

export interface AgentInfo {
  id: string;
  name: string;
  emoji: string;
  description: string;
  starters: string[];
  tools: AgentToolName[];
  /** Only for the owner. */
  instructions?: string;
  knowledgeBaseId?: string | null;
  shareToken?: string | null;
  mine: boolean;
}
