import { chat, DeepSeekError, isDeepSeekConfigured, type ChatMessage, type ChatUsage } from './ai/deepseek';
import { sql } from './db';
import { hasAccepted } from './legal/acceptance';
import { notifyPlatform } from './platform/notice-alerts';
import { getPlatformSettings } from './platform/settings';
import {
  DAILY_CALL_LIMIT,
  COMMISSION_AI_TOOLS,
  buildMessages,
  readProposal,
  readQuestion,
  type CommissionAiContext,
  type CommissionAiItem,
} from './setup-commission-ai';

export class SetupAiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Whether the AI can be offered in the first configuration, and whether the company still has to agree to it. */
export async function commissionAiStatus(organizationId: string, impersonating: boolean) {
  const available = isDeepSeekConfigured();
  // The owner working inside the account is the platform itself: no consent of the company is needed for them.
  const consented = impersonating || (available && (await hasAccepted(organizationId, 'ai_transfer')));
  return { available, consented };
}

/** How many times the model may fix a proposal it got wrong before the turn gives up. */
const FIX_ATTEMPTS = 2;

async function recordUsage(organizationId: string, userId: string, usage: ChatUsage, outcome: 'question' | 'proposal' | 'failed') {
  try {
    const { ai } = await getPlatformSettings();
    const cost = (usage.promptTokens * ai.inputCostPerMillion + usage.completionTokens * ai.outputCostPerMillion) / 1_000_000;
    await sql`
      INSERT INTO setup_ai_usage (organization_id, user_id, prompt_tokens, completion_tokens, cost, outcome)
      VALUES (${organizationId}, ${userId}, ${usage.promptTokens}, ${usage.completionTokens}, ${cost}, ${outcome})
    `;
  } catch (error) {
    console.error('[setup-ai] could not record usage:', error);
  }
}

/**
 * Something the company pays that the system cannot calculate yet: the NextRotta admins hear about it right away, since
 * it has to be built. One open notice per company, updated as the conversation goes.
 */
async function reportGap(organizationId: string, context: CommissionAiContext, unsupported: string[]) {
  try {
    await notifyPlatform({
      organizationId,
      category: 'growth',
      severity: 'warning',
      audience: 'owner',
      title: `Comissão pede o que o sistema ainda não calcula${context.organizationName ? `: ${context.organizationName}` : ''}`,
      body: [
        'Na configuração inicial, a IA não conseguiu montar esta parte da comissão. É preciso criar no sistema:',
        ...unsupported.map((item) => `• ${item}`),
        '',
        'Como a empresa descreveu:',
        context.description,
      ].join('\n'),
      href: `/plataforma/organizacoes/${organizationId}`,
      dedupeKey: `setup:commission-gap:${organizationId}`,
    });
  } catch (error) {
    console.error('[setup-ai] could not notify the team:', error);
  }
}

/** One turn: the next question, or a proposal the system already checked and ran. */
export async function nextCommissionAiTurn(input: {
  organizationId: string;
  userId: string;
  impersonating: boolean;
  context: CommissionAiContext;
  thread: CommissionAiItem[];
}): Promise<CommissionAiItem> {
  const status = await commissionAiStatus(input.organizationId, input.impersonating);
  if (!status.available) throw new SetupAiError('A IA não está disponível agora.', 503);
  if (!status.consented) throw new SetupAiError('A empresa precisa concordar com o envio ao provedor de IA antes.', 403);

  const [today] = await sql`
    SELECT COUNT(*)::int AS calls FROM setup_ai_usage
    WHERE organization_id = ${input.organizationId} AND created_at > NOW() - INTERVAL '1 day'
  `;
  if (Number(today?.calls ?? 0) >= DAILY_CALL_LIMIT) throw new SetupAiError('Muitas tentativas hoje. Continue sem a IA: a equipe NextRotta monta o cálculo com você.', 429);

  const messages: ChatMessage[] = buildMessages(input.context, input.thread);
  const usage: ChatUsage = { promptTokens: 0, completionTokens: 0 };
  const started = Date.now();
  try {
    for (let attempt = 0; attempt <= FIX_ATTEMPTS; attempt += 1) {
      const response = await chat(messages, COMMISSION_AI_TOOLS, 50_000 - (Date.now() - started));
      usage.promptTokens += response.usage.promptTokens;
      usage.completionTokens += response.usage.completionTokens;
      const call = response.message?.tool_calls?.[0];
      let args: unknown = {};
      try {
        args = call ? JSON.parse(call.function.arguments || '{}') : {};
      } catch {
        args = {};
      }

      if (call?.function.name === 'propor_calculo') {
        const read = readProposal(args, input.context);
        if (read.proposal) {
          await recordUsage(input.organizationId, input.userId, usage, 'proposal');
          if (read.proposal.unsupported.length) await reportGap(input.organizationId, input.context, read.proposal.unsupported);
          return { role: 'assistant', kind: 'proposal', proposal: read.proposal };
        }
        // Back to the model with what is wrong; the company never sees a broken calculation.
        messages.push({ role: 'assistant', content: null, tool_calls: [call] });
        messages.push({ role: 'tool', tool_call_id: call.id, content: `O sistema recusou as etapas: ${read.errors.join(' ')} Corrija e chame propor_calculo de novo.` });
        continue;
      }

      const question = readQuestion(call?.function.name === 'perguntar' ? args : {}, response.message?.content);
      if (question) {
        await recordUsage(input.organizationId, input.userId, usage, 'question');
        return { role: 'assistant', kind: 'question', ...question };
      }
      messages.push({ role: 'system', content: 'Responda chamando "perguntar" ou "propor_calculo".' });
    }
  } catch (error) {
    await recordUsage(input.organizationId, input.userId, usage, 'failed');
    if (error instanceof DeepSeekError) {
      console.error('[setup-ai] provider error:', error.status, error.message);
      throw new SetupAiError('A IA não respondeu agora. Tente de novo ou continue sem ela.', 502);
    }
    throw error;
  }
  await recordUsage(input.organizationId, input.userId, usage, 'failed');
  throw new SetupAiError('A IA não conseguiu montar o cálculo. Tente explicar de outro jeito ou continue sem ela.', 502);
}
