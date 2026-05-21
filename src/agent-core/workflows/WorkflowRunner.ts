


import { WorkflowDefinition, WorkflowStep } from './types';

export class WorkflowRunner {
  private def: WorkflowDefinition;
  private variables: Record<string, any> = {};
  private currentStepId: string | undefined;

  constructor(def: WorkflowDefinition, initialVariables?: Record<string, any>) {
    this.def = def;
    // initialize defaults
    def.variables.forEach(v => {
      this.variables[v.name] = v.defaultValue;
    });
    if (initialVariables) {
      Object.assign(this.variables, initialVariables);
    }
  }

  public async run(): Promise<void> {
    console.log(`[WorkflowRunner] Starting workflow: ${this.def.name}`);
    // Find initial step (assuming the first step in the array is the root)
    if (this.def.steps.length === 0) return;
    this.currentStepId = this.def.steps[0].id; // Simple approach. Or lookup a 'start' node

    while (this.currentStepId) {
      const step = this.def.steps.find(s => s.id === this.currentStepId);
      if (!step) {
         console.warn(`[WorkflowRunner] Step not found: ${this.currentStepId}`);
         break;
      }

      await this.executeStep(step);

      // Determine next step
      if (step.type === 'Condition' && step.branches) {
         // Evaluate condition config, pick branch
         const branch = evaluateCondition(step.config, this.variables) ? 'true' : 'false';
         this.currentStepId = step.branches[branch];
      } else {
         this.currentStepId = step.next;
      }
    }

    console.log(`[WorkflowRunner] Finished workflow: ${this.def.name}`);
  }

  private async executeStep(step: WorkflowStep) {
    console.log(`[WorkflowRunner] Executing step [${step.type}]: ${step.label}`);
    // Simulated delay for execution
    await new Promise(r => setTimeout(r, 500));

    // In a real implementation we would substitute variables here
    // Ex: replace {{varName}} in step.config strings
  }
}

function evaluateCondition(config: any, variables: Record<string, any>): boolean {
  // Mock condition
  return true;
}

