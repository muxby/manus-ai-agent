


import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { readParallelPair } from './workflowParallelPair';
import { MessageSquare, Terminal, GitBranch, Repeat, SplitSquareHorizontal, Workflow, AlignLeft, Link2, ListFilter, ListChecks, Filter, Eye } from 'lucide-react';

const BaseNode: React.FC<{
  title: string;
  icon: React.ElementType;
  colorClass: string;
  isDiamond?: boolean;
  isCircular?: boolean;
  isStart?: boolean;
  isEnd?: boolean;
}> = ({ title, icon: Icon, colorClass, isDiamond, isCircular, isStart, isEnd }) => {
  if (isDiamond) {
    return (
      <div className={`relative w-24 h-24 flex items-center justify-center rotate-45 border-2 ${colorClass} bg-bg-secondary shadow-lg rounded-sm`}>
        <Handle type="target" position={Position.Top} className="-rotate-45" />
        <div className="-rotate-45 flex flex-col items-center gap-1">
          <Icon size={16} />
        </div>
        <Handle type="source" position={Position.Bottom} className="-rotate-45" />
      </div>
    );
  }

  if (isCircular) {
    return (
      <div className={`w-20 h-20 rounded-full border-2 ${colorClass} bg-bg-secondary flex items-center justify-center shadow-lg relative`}>
        <Handle type="target" position={Position.Top} />
        <Icon size={20} />
        <Handle type="source" position={Position.Bottom} />
      </div>
    );
  }

  return (
    <div className={`group min-w-[150px] px-4 py-3 rounded-xl border-l-4 ${colorClass} bg-bg-secondary shadow-lg border border-y-border-subtle border-r-border-subtle relative`}>
      {!isStart && <Handle type="target" position={Position.Top} className="opacity-60 group-hover:opacity-100" />}
      <div className="flex items-center gap-2 font-semibold text-xs text-text-primary">
        <Icon size={14} className="opacity-70" />
        {title}
      </div>
      {!isEnd && <Handle type="source" position={Position.Bottom} className="opacity-60 group-hover:opacity-100" />}
    </div>
  );
};

export const UserMessageNode: React.FC = () => (
  <BaseNode title="Text input" icon={MessageSquare} colorClass="border-l-blue-500" isStart />
);

export const ToolCallNode: React.FC = () => (
  <BaseNode title="Word count" icon={Terminal} colorClass="border-l-purple-500" isEnd />
);

export const NormalizeWhitespaceNode = () => (
  <BaseNode title="Normalize whitespace" icon={AlignLeft} colorClass="border-l-accent-teal" />
);

export const TrimNonblankLinesNode = () => (
  <BaseNode title="Trim nonblank lines" icon={ListFilter} colorClass="border-l-accent-teal" />
);

export const DeduplicateLinesNode = () => (
  <BaseNode title="Remove duplicate lines" icon={ListChecks} colorClass="border-l-pink-500" />
);

export const ReviewTextNode = () => (
  <BaseNode title="Review text · Checkpoint" icon={Eye} colorClass="border-l-accent-teal" />
);

export const SplitFirstLineNode = () => (
  <div className="group min-w-[190px] px-4 py-3 rounded-xl border-l-4 border-l-accent-teal bg-bg-secondary shadow-lg border border-y-border-subtle border-r-border-subtle relative">
    <Handle type="target" position={Position.Top} className="opacity-60 group-hover:opacity-100" />
    <div className="flex items-center gap-2 font-semibold text-xs text-text-primary">
      <GitBranch size={14} className="opacity-70" /> Split first line
    </div>
    <p className="mt-1 text-[10px] text-text-tertiary">Two text outputs, sequential steps</p>
    <div className="grid grid-cols-2 text-center text-[10px] text-text-secondary mt-2">
      <span>First line</span><span>Rest</span>
    </div>
    <Handle id="first-line" type="source" position={Position.Bottom} style={{ left: '25%' }} className="opacity-60 group-hover:opacity-100" />
    <Handle id="rest" type="source" position={Position.Bottom} style={{ left: '75%' }} className="opacity-60 group-hover:opacity-100" />
  </div>
);

export const FilterLinesNode: React.FC = () => (
  <BaseNode title="Keep matching lines" icon={Filter} colorClass="border-l-accent-teal" />
);

export const CreateSlugNode = () => (
  <BaseNode title="Create slug" icon={Link2} colorClass="border-l-pink-500" />
);

export const JoinTextNode = () => (
  <div className="group min-w-[170px] px-4 py-3 rounded-xl border-l-4 border-l-accent-teal bg-bg-secondary shadow-lg border border-y-border-subtle border-r-border-subtle relative">
    <Handle id="first" type="target" position={Position.Top} style={{ left: '25%' }} className="opacity-60 group-hover:opacity-100" />
    <Handle id="second" type="target" position={Position.Top} style={{ left: '75%' }} className="opacity-60 group-hover:opacity-100" />
    <div className="grid grid-cols-2 text-center text-[10px] text-text-tertiary mb-2">
      <span>First</span><span>Second</span>
    </div>
    <div className="flex items-center gap-2 font-semibold text-xs text-text-primary">
      <Link2 size={14} className="opacity-70" /> Join text
    </div>
    <p className="mt-1 text-[10px] text-text-tertiary">One line break</p>
    <Handle type="source" position={Position.Bottom} className="opacity-60 group-hover:opacity-100" />
  </div>
);

export const ConditionNode = () => (
  <div className="group min-w-[190px] px-4 py-3 rounded-xl border-l-4 border-l-amber-500 bg-bg-secondary shadow-lg border border-y-border-subtle border-r-border-subtle relative">
    <Handle type="target" position={Position.Top} className="opacity-60 group-hover:opacity-100" />
    <div className="flex items-center gap-2 font-semibold text-xs text-text-primary">
      <GitBranch size={14} className="opacity-70" /> If text contains
    </div>
    <p className="mt-1 text-[10px] text-text-tertiary">Exact literal, case-sensitive</p>
    <div className="grid grid-cols-2 text-center text-[10px] text-text-secondary mt-2">
      <span>Match</span><span>Otherwise</span>
    </div>
    <Handle id="match" type="source" position={Position.Bottom} style={{ left: '25%' }} className="opacity-60 group-hover:opacity-100" />
    <Handle id="otherwise" type="source" position={Position.Bottom} style={{ left: '75%' }} className="opacity-60 group-hover:opacity-100" />
  </div>
);

export const LoopNode: React.FC = () => (
  <BaseNode title="Repeat text (fixed count)" icon={Repeat} colorClass="border-l-accent-teal" />
);

export const ForEachLineNode: React.FC = () => (
  <BaseNode title="For each nonblank line · Normalize whitespace" icon={Repeat} colorClass="border-l-accent-teal" isEnd />
);

// A legacy or imported custom label cannot enable execution. Only an exact
// configured pair gains the terminal two-worker presentation.
export const ParallelNode: React.FC<any> = ({data}) => {
  const pair=readParallelPair(data?.parallelPair);
  return <BaseNode title={pair?'Parallel text pair · Two workers':'Parallel · Diagram only'}
    icon={SplitSquareHorizontal} colorClass="border-l-pink-500" isEnd={!!pair} />;
};

export const SubWorkflowNode: React.FC<any> = ({ data }) => (
  <BaseNode title={data?.subworkflow?.name ? 'Sub-Workflow: '+data.subworkflow.name : 'Sub-Workflow · Not configured'} icon={Workflow} colorClass="border-l-slate-500" />
);

export const nodeTypes = {
  UserMessage: UserMessageNode,
  ToolCall: ToolCallNode,
  NormalizeWhitespace: NormalizeWhitespaceNode,
  TrimNonblankLines: TrimNonblankLinesNode,
  DeduplicateLines: DeduplicateLinesNode,
  ReviewText: ReviewTextNode,
  SplitFirstLine: SplitFirstLineNode,
  FilterLines: FilterLinesNode,
  CreateSlug: CreateSlugNode,
  JoinText: JoinTextNode,
  Condition: ConditionNode,
  Loop: LoopNode,
  ForEachLine: ForEachLineNode,
  Parallel: ParallelNode,
  SubWorkflow: SubWorkflowNode,
};

