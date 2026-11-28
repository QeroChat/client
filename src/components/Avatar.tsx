import { useEffect, useState } from 'react';
import { initials, safeImageUrl } from '../utils';

interface Props {
  user: { name: string; avatar?: string | null };
  cls: string;
}

export default function Avatar({ user, cls }: Props) {
  const src = safeImageUrl(user.avatar);
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [src]);

  return (
      <span className={'avatar ' + cls}>
        <span className="ini">{initials(user.name || '? ?')}</span>
        {src && !failed && (
            <img
                src={src}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setFailed(true)}
            />
        )}
      </span>
  );
}
