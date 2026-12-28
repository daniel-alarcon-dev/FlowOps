import { useState, useRef, useEffect } from 'react';
import Layout from '@/components/Layout';
import { useStore } from '@/lib/store';
import { useChat, useChatMessages, useChatStream, useSendMessage } from '@/lib/hooks';
import { ListState, LoadMore } from '@/components/ListState';
import { motion } from 'framer-motion';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Send } from 'lucide-react';
import { useToast } from "@/hooks/use-toast";
import ProfileAvatar from '@/components/ProfileAvatar';
import type { ChatMessage } from '@shared/schema';

const QUICK_REPLIES = [
  "Who can cover my shift? 🔄",
  "Inventory arrived 📦",
  "Need help front 🆘",
  "Backup needed 🏃",
  "Break time ☕",
  "All clear ✅",
  "Kitchen is busy 🔥",
  "Printer paper out 🖨️",
  "Manager needed 👔"
];

export default function Chat() {
  const { currentUser } = useStore();
  const { toast } = useToast();

  const chatQuery = useChat();
  const messages = useChatMessages();
  useChatStream(Boolean(currentUser));
  const sendMessageMutation = useSendMessage();

  const [newMessage, setNewMessage] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  // Scroll on new messages only; loading older ones must not jump to the bottom.
  const lastMessageId = messages[messages.length - 1]?.id;

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [lastMessageId]);

  const handleSend = async () => {
    if (!newMessage.trim() || !currentUser || sendMessageMutation.isPending) return;

    try {
      await sendMessageMutation.mutateAsync({
        text: newMessage.trim(),
        type: 'text',
      });
      setNewMessage('');
    } catch (error) {
      console.error("Error sending message:", error);
      toast({ title: "Error", description: "Failed to send message", variant: "destructive" });
    }
  };

  const handleQuickReply = (text: string) => {
    setNewMessage(text);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const formatTime = (dateString: string | Date) => {
    const date = new Date(dateString);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const isOwnMessage = (msg: ChatMessage) => {
    if (msg.senderId && currentUser?.id) return msg.senderId === currentUser.id;
    return msg.sender === currentUser?.name;
  };

  return (
    <Layout title="Team Chat" showBack>
      <div className="flex flex-col h-[calc(100dvh-167px-max(env(safe-area-inset-top),20px)-max(env(safe-area-inset-bottom),20px))] min-h-80 relative">
        <ScrollArea className="flex-1 pr-4 -mr-4 pb-2">
          <LoadMore
            hidden={!chatQuery.hasNextPage}
            pending={chatQuery.isFetchingNextPage}
            onClick={() => { void chatQuery.fetchNextPage(); }}
          />
          <ListState
            isLoading={chatQuery.isLoading}
            isError={chatQuery.isError}
            isEmpty={messages.length === 0}
            emptyLabel="No messages yet."
            errorLabel="Chat could not be loaded."
            onRetry={() => { void chatQuery.refetch(); }}
          >
            <div className="space-y-6 py-4">
              {messages.map((msg) => {
                const isCurrentUser = isOwnMessage(msg);

                return (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`flex items-end gap-3 ${isCurrentUser ? 'flex-row-reverse' : ''}`}
                  >
                    {!isCurrentUser && (
                      <div className="shrink-0">
                        <ProfileAvatar
                          user={{
                            name: msg.sender,
                            avatarUrl: undefined
                          }}
                          className="w-8 h-8 border border-white/10"
                          iconClassName="w-4 h-4"
                        />
                      </div>
                    )}

                    <div className={`max-w-[75%] ${isCurrentUser ? 'items-end' : 'items-start'} flex flex-col`}>
                      {!isCurrentUser && (
                        <span className="text-[10px] text-muted-foreground ml-1 mb-1 block">
                          {msg.sender} <span className="opacity-50 text-[9px]">({msg.senderRole})</span>
                        </span>
                      )}

                      <div
                        className={`p-3 rounded-2xl text-sm border ${
                          isCurrentUser
                            ? 'bg-flow-green text-black border-flow-green rounded-br-sm'
                            : 'bg-[#1C1C1E] text-white border-white/10 rounded-bl-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap wrap-anywhere">{msg.text}</p>
                      </div>

                      <span className="text-[9px] text-muted-foreground mx-1 mt-1 block">
                        {formatTime(msg.timestamp)}
                      </span>
                    </div>
                  </motion.div>
                );
              })}
              <div ref={scrollRef} />
            </div>
          </ListState>
        </ScrollArea>

        <div className="mt-auto">
          {!newMessage && (
            <div className="w-full overflow-x-auto pb-3 pt-1 no-scrollbar">
              <div className="flex gap-2 px-1 w-max">
                {QUICK_REPLIES.map((reply) => (
                  <button
                    type="button"
                    key={reply}
                    onClick={() => handleQuickReply(reply)}
                    className="whitespace-nowrap bg-white/5 hover:bg-white/10 border border-white/10 rounded-full px-4 py-2 text-xs font-medium text-white transition-colors active:scale-95"
                  >
                    {reply}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-black/40 p-2 pl-2 rounded-4xl border border-white/10 flex items-center gap-2">
            <Input
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              onKeyDown={handleKeyPress}
              aria-label="Chat message"
              maxLength={2000}
              placeholder={`Message as ${currentUser?.name.split(' ')[0]}...`}
              className="bg-transparent border-none focus-visible:ring-0 text-white h-10 px-2 flex-1 placeholder:text-muted-foreground"
            />

            <Button
              type="button"
              aria-label="Send message"
              onClick={handleSend}
              size="icon"
              className={`rounded-full h-10 w-10 shrink-0 transition-all ${
                newMessage.trim()
                  ? 'bg-white/10 text-white hover:bg-white/20'
                  : 'bg-white/5 text-muted-foreground opacity-50'
              }`}
              disabled={!newMessage.trim() || sendMessageMutation.isPending}
            >
              <Send className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </div>
    </Layout>
  );
}
