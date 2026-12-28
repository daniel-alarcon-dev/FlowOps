import { useState, useMemo } from 'react';
import Layout from '@/components/Layout';
import {
  useChecklists, useDailyChecks, useCreateDailyCheck, useDeleteDailyCheck,
  useCreateChecklist, useUpdateChecklist, useDeleteChecklist,
} from '@/lib/hooks';
import { ListState } from '@/components/ListState';
import { useStore } from '@/lib/store';
import { canEditOperations } from '@shared/access';
import type { ChecklistListType } from '@shared/requests';
import type { ChecklistItem, DailyCheck } from '@shared/schema';
import { cn } from '@/lib/utils';
import { motion } from 'framer-motion';
import {
  Check, Sun, Moon, Clock,
  ChevronLeft, ChevronRight, Calendar as CalendarIcon, Info,
  Plus, Trash2, Edit2, Save, type LucideIcon
} from 'lucide-react';
import { format, addDays, subDays, isToday } from 'date-fns';
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";

const checklistTypes = {
  Opening: "opening",
  Shift: "shift",
  Closing: "closing",
} as const satisfies Record<string, ChecklistListType>;

type ChecklistCategory = keyof typeof checklistTypes;

interface TaskColumnProps {
  title: string;
  icon: LucideIcon;
  color: string;
  bg: string;
  templates: ChecklistItem[];
  checks: DailyCheck[];
  canManageTemplates: boolean;
  onAdd: () => void;
  onOpen: (template: ChecklistItem) => void;
  onToggle: (template: ChecklistItem) => void;
}

function completionFor(checks: DailyCheck[], templateId: string): DailyCheck | undefined {
  return checks.find((check) => check.checklistItemId === templateId);
}

function TaskColumn({
  title, icon: Icon, color, bg, templates, checks, canManageTemplates, onAdd, onOpen, onToggle,
}: TaskColumnProps) {
  const totalCount = templates.length;
  const completedCount = templates.filter((tpl) => completionFor(checks, tpl.id)).length;
  const progress = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  return (
    <div className="bg-card border border-white/5 rounded-3xl overflow-hidden flex flex-col h-full shadow-lg">
      <div className="p-5 border-b border-white/5 bg-white/2 relative overflow-hidden">
        <div className={cn("absolute bottom-0 left-0 h-1 transition-all duration-700", color.replace('text-', 'bg-'))} style={{ width: `${progress}%`, opacity: 0.3 }} />

        <div className="flex justify-between items-start mb-3 relative z-10">
           <div className={cn("w-10 h-10 rounded-xl flex items-center justify-center shadow-inner", bg, color)}>
              <Icon className="w-5 h-5" />
           </div>
           <span className={cn("text-xl font-black tabular-nums tracking-tight", color)}>{Math.round(progress)}%</span>
        </div>
        <div className="relative z-10 flex justify-between items-end">
          <div>
              <h3 className="text-base font-bold text-white uppercase tracking-wider">{title}</h3>
              <p className="text-[10px] text-muted-foreground font-medium mt-0.5">{completedCount} of {totalCount} Done</p>
          </div>
          {canManageTemplates && (
              <button
                  type="button"
                  aria-label={`Add ${title} task`}
                  onClick={onAdd}
                  className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/20 flex items-center justify-center text-muted-foreground hover:text-white transition-colors"
              >
                  <Plus className="w-4 h-4" />
              </button>
          )}
        </div>
      </div>

      <div className="p-3 space-y-2 flex-1 overflow-y-auto bg-black/10">
         <ListState isLoading={false} isError={false} isEmpty={templates.length === 0} emptyLabel="No tasks yet.">
         {templates.map((tpl) => {
           const isCompleted = !!completionFor(checks, tpl.id);

           return (
             <motion.div
               key={tpl.id}
               layout
               className={cn(
                 "group p-3 rounded-xl border flex items-center gap-3 transition-all duration-200",
                 isCompleted
                    ? "bg-flow-green/10 border-flow-green/20 shadow-[0_0_15px_rgba(74,222,128,0.05)]"
                    : "bg-[#1C1C1E] border-white/5 hover:border-white/10 hover:bg-white/5"
               )}
             >
               <button
                  type="button"
                  aria-label={isCompleted ? `Mark ${tpl.text} as not done` : `Mark ${tpl.text} as done`}
                  aria-pressed={isCompleted}
                  onClick={() => onToggle(tpl)}
                  className={cn(
                      "w-9 h-9 rounded-full border flex items-center justify-center shrink-0 transition-colors duration-300 z-10",
                      isCompleted
                      ? "bg-flow-green border-flow-green text-black"
                      : "border-white/20 text-transparent hover:border-white/40 bg-black/20"
                  )}
               >
                  <Check className="w-4 h-4 stroke-4" />
               </button>

               <button type="button" onClick={() => onOpen(tpl)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
               <div className="flex-1 min-w-0">
                  <span className={cn(
                      "text-sm font-medium leading-tight transition-colors block line-clamp-2 wrap-break-word",
                      isCompleted ? "text-white" : "text-white/70"
                  )}>
                      {tpl.text}
                  </span>
               </div>

               <Info className="w-3 h-3 text-white/10 group-hover:text-white/30 shrink-0" />
               </button>
             </motion.div>
           );
         })}
         </ListState>
      </div>
    </div>
  );
}

export default function WeeklyTasks() {
  const { currentUser } = useStore();
  const { toast } = useToast();

  const [selectedDate, setSelectedDate] = useState(new Date());

  const [viewingTask, setViewingTask] = useState<{ template: ChecklistItem; categoryId: ChecklistCategory } | null>(null);
  const [isEditingMode, setIsEditingMode] = useState(false);
  const [editedText, setEditedText] = useState("");

  const [isAddingTask, setIsAddingTask] = useState<{ category: ChecklistCategory } | null>(null);
  const [newTaskText, setNewTaskText] = useState("");

  const openingQuery = useChecklists("opening");
  const shiftQuery = useChecklists("shift");
  const closingQuery = useChecklists("closing");
  const { data: openingTemplates = [] } = openingQuery;
  const { data: shiftTemplates = [] } = shiftQuery;
  const { data: closingTemplates = [] } = closingQuery;
  const listsLoading = openingQuery.isLoading || shiftQuery.isLoading || closingQuery.isLoading;
  const listsError = openingQuery.isError || shiftQuery.isError || closingQuery.isError;

  const dateKey = useMemo(() => format(selectedDate, 'yyyy-MM-dd'), [selectedDate]);
  const checksQuery = useDailyChecks(dateKey);
  const { data: checks = [] } = checksQuery;

  const createCheckMutation = useCreateDailyCheck();
  const deleteCheckMutation = useDeleteDailyCheck();

  const createChecklistMutation = useCreateChecklist();
  const updateChecklistMutation = useUpdateChecklist();
  const deleteChecklistMutation = useDeleteChecklist();

  const canManageTemplates = canEditOperations(currentUser ?? undefined);

  const handlePrevDay = () => setSelectedDate(prev => subDays(prev, 1));
  const handleNextDay = () => setSelectedDate(prev => addDays(prev, 1));
  const handleToday = () => setSelectedDate(new Date());

  const toggleItem = (template: ChecklistItem) => {
      if (createCheckMutation.isPending || deleteCheckMutation.isPending) return;
      const existingRecord = completionFor(checks, template.id);
      const onError = (error: Error) => {
        toast({ title: "Could not update task", description: error.message, variant: "destructive" });
      };

      if (existingRecord) {
          deleteCheckMutation.mutate(existingRecord.id, { onError });
      } else {
          createCheckMutation.mutate({
              checklistItemId: template.id,
              date: dateKey,
          }, { onError });
      }
  };

  const handleAddNewTemplate = () => {
      if (!isAddingTask || !newTaskText.trim()) return;

      createChecklistMutation.mutate({
          text: newTaskText.trim(),
          listType: checklistTypes[isAddingTask.category],
      }, {
        onError: (error) => toast({ title: "Could not add task", description: error.message, variant: "destructive" }),
        onSuccess: () => {
          setIsAddingTask(null);
          setNewTaskText("");
          toast({ title: "Task Added", description: "Added to the checklist successfully." });
        },
      });
  };

  const handleUpdateTemplate = () => {
      if (!viewingTask || !editedText.trim()) return;

      updateChecklistMutation.mutate({
          id: viewingTask.template.id,
          updates: { text: editedText.trim() }
      }, {
        onError: (error) => toast({ title: "Could not update task", description: error.message, variant: "destructive" }),
        onSuccess: () => {
          setIsEditingMode(false);
          setViewingTask(null);
          toast({ title: "Task Updated", description: "Checklist item updated." });
        },
      });
  };

  const handleDeleteTemplate = () => {
      if (!viewingTask) return;
      if (window.confirm("Are you sure you want to delete this task permanently from the list?")) {
          deleteChecklistMutation.mutate(viewingTask.template.id, {
            onError: (error) => toast({ title: "Could not delete task", description: error.message, variant: "destructive" }),
            onSuccess: () => {
              setViewingTask(null);
              toast({ title: "Task Deleted", description: "Removed from checklist." });
            },
          });
      }
  };

  const isViewingTaskCompleted = viewingTask
    ? !!completionFor(checks, viewingTask.template.id)
    : false;

  return (
    <Layout title="Daily Tasks" showBack={true}>

      <div className="mb-6 flex flex-col gap-4">
        <div className="flex items-center justify-between bg-card p-2 rounded-2xl border border-white/5">
            <Button type="button" aria-label="Previous day" variant="ghost" size="icon" onClick={handlePrevDay} className="text-muted-foreground hover:text-white hover:bg-white/5 rounded-xl h-12 w-12">
                <ChevronLeft className="w-6 h-6" />
            </Button>

            <button type="button" aria-label="Go to today" className="text-center flex flex-col items-center cursor-pointer" onClick={handleToday}>
                <div className="flex items-center gap-2 text-flow-green text-xs font-bold uppercase tracking-widest mb-0.5">
                    <CalendarIcon className="w-3 h-3" />
                    {isToday(selectedDate) ? "Today" : format(selectedDate, "MMM yyyy")}
                </div>
                <div className="text-2xl font-black text-white tracking-tight">
                    {format(selectedDate, 'EEEE, do')}
                </div>
            </button>

            <Button type="button" aria-label="Next day" variant="ghost" size="icon" onClick={handleNextDay} className="text-muted-foreground hover:text-white hover:bg-white/5 rounded-xl h-12 w-12">
                <ChevronRight className="w-6 h-6" />
            </Button>
        </div>
      </div>

      <ListState
        isLoading={listsLoading || checksQuery.isLoading}
        isError={listsError || checksQuery.isError}
        errorLabel="Tasks could not be loaded."
        onRetry={() => {
          void openingQuery.refetch();
          void shiftQuery.refetch();
          void closingQuery.refetch();
          void checksQuery.refetch();
        }}
      >
      <div className="grid grid-cols-1 gap-4 pb-20">
        {([
          { title: "Opening", icon: Sun, color: "text-blue-400", bg: "bg-blue-500/10", templates: openingTemplates, categoryId: "Opening" },
          { title: "Shift", icon: Clock, color: "text-orange-400", bg: "bg-orange-500/10", templates: shiftTemplates, categoryId: "Shift" },
          { title: "Closing", icon: Moon, color: "text-purple-400", bg: "bg-purple-500/10", templates: closingTemplates, categoryId: "Closing" },
        ] as const).map((column) => (
          <TaskColumn
            key={column.categoryId}
            title={column.title}
            icon={column.icon}
            color={column.color}
            bg={column.bg}
            templates={column.templates}
            checks={checks}
            canManageTemplates={!!canManageTemplates}
            onAdd={() => setIsAddingTask({ category: column.categoryId })}
            onOpen={(template) => {
              setViewingTask({ template, categoryId: column.categoryId });
              setEditedText(template.text);
              setIsEditingMode(false);
            }}
            onToggle={toggleItem}
          />
        ))}
      </div>
      </ListState>

      <Dialog open={!!viewingTask} onOpenChange={() => setViewingTask(null)}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
            <DialogHeader className="flex flex-row items-center justify-between pr-8">
                <DialogTitle className="text-xl">
                    {isEditingMode ? 'Edit Task' : 'Task Details'}
                </DialogTitle>

                {canManageTemplates && !isEditingMode && (
                    <div className="flex items-center gap-1">
                        <Button type="button" aria-label="Edit task" size="icon" variant="ghost" onClick={() => setIsEditingMode(true)} className="h-8 w-8 text-muted-foreground hover:text-white hover:bg-white/10 rounded-full">
                            <Edit2 className="w-4 h-4" />
                        </Button>
                        <Button type="button" aria-label="Delete task" size="icon" variant="ghost" onClick={handleDeleteTemplate} className="h-8 w-8 text-muted-foreground hover:text-red-500 hover:bg-red-500/10 rounded-full">
                            <Trash2 className="w-4 h-4" />
                        </Button>
                    </div>
                )}
            </DialogHeader>

            <div className="py-6">
                {isEditingMode ? (
                    <div className="space-y-3">
                        <label htmlFor="weekly-task-edit" className="sr-only">Task description</label>
                        <Input
                            id="weekly-task-edit"
                            autoFocus
                            value={editedText}
                            onChange={(e) => setEditedText(e.target.value)}
                            className="bg-black/20 border-white/10 text-lg font-medium"
                        />
                        <p className="text-xs text-muted-foreground">This will update the task for everyone.</p>
                    </div>
                ) : (
                    <>
                        <p className="text-lg text-white font-medium leading-relaxed">
                            {viewingTask?.template.text}
                        </p>
                        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground bg-white/5 p-2 rounded-lg">
                            <span className="uppercase font-bold text-[10px] tracking-wider bg-white/10 px-1.5 py-0.5 rounded">
                                {viewingTask?.categoryId}
                            </span>
                            <span>Task for {format(selectedDate, 'MMM do')}</span>
                        </div>
                    </>
                )}
            </div>

            <DialogFooter className="flex-col gap-2 sm:flex-row">
                {isEditingMode ? (
                    <div className="flex gap-2 w-full">
                        <Button variant="outline" onClick={() => setIsEditingMode(false)} className="flex-1 border-white/10 hover:bg-white/5 text-white">Cancel</Button>
                        <Button onClick={handleUpdateTemplate} disabled={updateChecklistMutation.isPending} className="flex-1 bg-blue-500 text-white font-bold"><Save className="w-4 h-4 mr-2"/> Save</Button>
                    </div>
                ) : (
                    <>
                        <Button
                            disabled={createCheckMutation.isPending || deleteCheckMutation.isPending}
                            onClick={() => {
                                if (viewingTask) {
                                    toggleItem(viewingTask.template);
                                    setViewingTask(null);
                                }
                            }}
                            className={cn(
                                "w-full font-bold h-12 text-base",
                                isViewingTaskCompleted
                                    ? "bg-white/10 text-white hover:bg-white/20"
                                    : "bg-flow-green text-black hover:bg-flow-green/90"
                            )}
                        >
                            {isViewingTaskCompleted ? (
                                <>Mark as Incomplete</>
                            ) : (
                                <><Check className="w-5 h-5 mr-2" /> Mark as Done</>
                            )}
                        </Button>

                        <Button variant="ghost" onClick={() => setViewingTask(null)} className="w-full text-muted-foreground hover:text-white">
                            Close
                        </Button>
                    </>
                )}
            </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!isAddingTask} onOpenChange={() => setIsAddingTask(null)}>
        <DialogContent className="bg-[#1C1C1E] border-white/10 text-white w-[90%] rounded-2xl p-6">
            <DialogHeader>
                <DialogTitle>Add to {isAddingTask?.category}</DialogTitle>
            </DialogHeader>
            <div className="py-4">
                <label htmlFor="weekly-task-description" className="text-xs font-bold uppercase text-muted-foreground mb-1 block">Task Description</label>
                <Input
                    id="weekly-task-description"
                    autoFocus
                    value={newTaskText}
                    onChange={(e) => setNewTaskText(e.target.value)}
                    placeholder="e.g. Check temperature log"
                    className="bg-black/20 border-white/10"
                />
            </div>
            <DialogFooter>
                <Button onClick={handleAddNewTemplate} disabled={createChecklistMutation.isPending} className="w-full bg-flow-green text-black font-bold">
                    Add Task
                </Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>

    </Layout>
  );
}
