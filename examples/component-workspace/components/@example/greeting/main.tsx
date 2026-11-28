import { useUser } from '@portal/runtime';
import { Card, CardContent } from 'components:card';

type Options = { greeting?: string };

/**
 * components:example/greeting: greets the signed-in user by first name. No server script: useUser() already has
 * the name on the client.
 */
export default function Greeting({ options = {} }: { options?: Options }) {
    const user = useUser();
    const name = user.firstName || user.name || 'there';
    return (
        <Card>
            <CardContent>
                <p className="text-lg font-medium">
                    {options.greeting || 'Hello'}, {name}
                </p>
            </CardContent>
        </Card>
    );
}
