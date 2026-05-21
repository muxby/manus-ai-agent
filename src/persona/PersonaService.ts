/**
 * Persona Configuration Service
 * Task 1: Generic Agent Identity & Persona Configuration System
 */

import { configManager } from '../config/ConfigManager';
import { PersonaConfig } from '../config/types';

export interface PersonaContext {
  name: string;
  description: string;
  tone: string;
  expertise: string;
  constraints: string;
  currentDate: string;
  timezone: string;
  toolsList: string;
  reactFormat: string;
  memories: string;
  taskGraph: string;
  customInstructions: string;
}

export class PersonaService {
  private static instance: PersonaService;

  static getInstance(): PersonaService {
    if (!PersonaService.instance) {
      PersonaService.instance = new PersonaService();
    }
    return PersonaService.instance;
  }

  getPersona(personaId?: string): PersonaConfig {
    const config = configManager.getSection('persona');
    const id = personaId || config.defaultPersonaId;
    return config.personas.find((p) => p.id === id) || this.getFallbackPersona();
  }

  getAllPersonas(): PersonaConfig[] {
    return configManager.getSection('persona').personas;
  }

  getFallbackPersona(): PersonaConfig {
    return {
      id: 'fallback',
      name: 'AI Assistant',
      description: 'A neutral AI assistant',
      tone: 'helpful and professional',
      expertise: ['general assistance'],
      behavioralConstraints: ['be helpful and accurate'],
      systemPromptTemplate:
        'You are {{name}}, a {{description}}.\n' +
        'Current date and time: {{currentDate}} ({{timezone}}).\n\n' +
        '# Tools\n{{toolsList}}\n\n' +
        '# Output Format\n{{reactFormat}}\n' +
        '{{memories}}\n{{taskGraph}}\n{{customInstructions}}',
    };
  }

  buildSystemPrompt(
    personaId: string | undefined,
    context: Omit<PersonaContext, 'name' | 'description' | 'tone' | 'expertise' | 'constraints'>
  ): string {
    const persona = this.getPersona(personaId);
    return this.interpolateTemplate(persona, context);
  }

  private interpolateTemplate(
    persona: PersonaConfig,
    context: Omit<PersonaContext, 'name' | 'description' | 'tone' | 'expertise' | 'constraints'>
  ): string {
    let prompt = persona.systemPromptTemplate;

    prompt = prompt.replace(/\{\{name\}\}/g, persona.name);
    prompt = prompt.replace(/\{\{description\}\}/g, persona.description);
    prompt = prompt.replace(/\{\{tone\}\}/g, persona.tone);
    prompt = prompt.replace(/\{\{expertise\}\}/g, persona.expertise.join(', '));
    prompt = prompt.replace(/\{\{constraints\}\}/g, persona.behavioralConstraints.join('; '));
    prompt = prompt.replace(/\{\{currentDate\}\}/g, context.currentDate);
    prompt = prompt.replace(/\{\{timezone\}\}/g, context.timezone);
    prompt = prompt.replace(/\{\{toolsList\}\}/g, context.toolsList);
    prompt = prompt.replace(/\{\{reactFormat\}\}/g, context.reactFormat);
    prompt = prompt.replace(/\{\{memories\}\}/g, context.memories || '');
    prompt = prompt.replace(/\{\{taskGraph\}\}/g, context.taskGraph || '');
    prompt = prompt.replace(/\{\{customInstructions\}\}/g, context.customInstructions || '');

    return prompt;
  }
}

export const personaService = PersonaService.getInstance();
