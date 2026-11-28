import { useServer } from '@portal/runtime';
import { UserAvatar } from 'components:avatar';
import { Card, CardContent } from 'components:card';
import { Skeleton } from 'components:skeleton';

type Options = { showEmail?: boolean };
type User = { sysId: string; name: string; title: string; department: string; email: string };

/**
 * components:example/user-card: the signed-in user's name, title, department and email, read by server.js.
 *
 * useServer() gives `data` (undefined until the first result), `pending` (on-load: true until the page's
 * initialize result for the current URL params arrives) and `error`. The skeleton covers both "pending" and
 * "no data yet", so the card never flashes an empty state.
 */
export default function UserCard({ options = {} }: { options?: Options }) {
    const { data, pending, error } = useServer();
    const user = data ? (data.user as User | null) : undefined;
    return (
        <Card>
            <CardContent className="flex items-center gap-3">
                {error ? (
                    <p className="text-sm text-destructive">{error.message}</p>
                ) : pending || user === undefined ? (
                    <>
                        <Skeleton className="size-10 rounded-full" />
                        <div className="flex flex-col gap-2">
                            <Skeleton className="h-4 w-32" />
                            <Skeleton className="h-3 w-24" />
                        </div>
                    </>
                ) : user === null ? (
                    <p className="text-sm text-muted-foreground">No user record to show.</p>
                ) : (
                    <>
                        <UserAvatar name={user.name} size="lg" />
                        <div className="min-w-0">
                            <p className="truncate font-medium">{user.name}</p>
                            <p className="truncate text-sm text-muted-foreground">
                                {[user.title, user.department].filter(Boolean).join(' · ')}
                            </p>
                            {options.showEmail !== false && user.email ? (
                                <p className="truncate text-sm">{user.email}</p>
                            ) : null}
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    );
}
