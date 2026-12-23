-- Additive, staged desktop handoff. Never grants direct table access or a customer session to a desktop.
-- Existing authenticated server verifies the account; the existing server-only secret gates the RPC.
create table public.living_film_pairs (
  pair_id text primary key check (pair_id ~ '^[0-9]{10}[.][0-9a-f]{64}$'),
  owner_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create table public.living_film_devices (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  unique(id,owner_id)
);
create table public.living_film_jobs (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  source_path text not null,
  source_size bigint not null check (source_size>0 and source_size<=314572800),
  source_mime text not null check (source_mime in ('video/mp4','video/webm','video/quicktime')),
  brief jsonb not null,
  requested_ms bigint not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued','claimed','canceled')),
  claimed_at timestamptz,
  foreign key(device_id,owner_id) references public.living_film_devices(id,owner_id) on delete cascade
);
create index living_film_devices_owner on public.living_film_devices(owner_id,expires_at);
create index living_film_pairs_owner on public.living_film_pairs(owner_id,expires_at);
create index living_film_jobs_device on public.living_film_jobs(device_id,status,expires_at);
create index living_film_jobs_owner on public.living_film_jobs(owner_id,created_at);
alter table public.living_film_pairs enable row level security;
alter table public.living_film_devices enable row level security;
alter table public.living_film_jobs enable row level security;
revoke all on public.living_film_pairs,public.living_film_devices,public.living_film_jobs from public,anon,authenticated;

-- Exactly the existing server-to-database RPC pattern, with a fail-closed positive secret match.
-- No client Supabase token, raw pairing proof, device token, or claim token is written to these tables.
create or replace function public.living_film_desktop(op text,args jsonb,server_secret text)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  owner uuid; device uuid; job uuid; pair text; token text; issued timestamptz;
  now_at timestamptz := clock_timestamp();
  expires timestamptz;
  d public.living_film_devices%rowtype;
  j public.living_film_jobs%rowtype;
  p public.living_film_pairs%rowtype;
  source text; size_bytes bigint; mime text; brief jsonb; requested bigint;
  result jsonb;
begin
  if server_secret is null or btrim(server_secret)='' or not exists (
    select 1 from public.app_secrets s where s.key='webhook' and s.value=server_secret and btrim(s.value)<>''
  ) then raise exception 'not allowed'; end if;
  if op is null or jsonb_typeof(args) is distinct from 'object' or octet_length(args::text)>16000 then
    return jsonb_build_object('status','invalid'); end if;
  if op in ('approve','redeem') then
    pair := args->>'pairId';
    if pair is null or pair !~ '^[0-9]{10}[.][0-9a-f]{64}$' then return jsonb_build_object('status','invalid'); end if;
    issued := to_timestamp(split_part(pair,'.',1)::bigint);
    if issued>now_at+interval '30 seconds' or issued+interval '5 minutes'<=now_at then return jsonb_build_object('status','expired'); end if;
  end if;
  if op in ('approve','list','queue','status','cancel','revoke') then
    owner := (args->>'ownerId')::uuid;
    if owner is null then return jsonb_build_object('status','invalid'); end if;
  end if;
  if op='approve' then
    perform pg_advisory_xact_lock(hashtextextended('living-film:owner:'||owner::text,0));
    delete from public.living_film_pairs where expires_at<now_at-interval '1 day';
    delete from public.living_film_devices where expires_at<now_at-interval '1 day';
    delete from public.living_film_jobs where expires_at<now_at-interval '1 day';
    select * into p from public.living_film_pairs x where x.pair_id=pair;
    if found then
      if p.owner_id=owner and p.expires_at>now_at and p.consumed_at is null then return jsonb_build_object('status','approved'); end if;
      return jsonb_build_object('status','unavailable');
    end if;
    if (select count(*) from public.living_film_pairs x where x.expires_at>now_at and x.consumed_at is null)>=5000
      or (select count(*) from public.living_film_pairs x where x.owner_id=owner and x.expires_at>now_at and x.consumed_at is null)>=3
      or (select count(*) from public.living_film_devices x where x.owner_id=owner and x.expires_at>now_at and x.revoked_at is null)>=5
      then return jsonb_build_object('status','limited'); end if;
    insert into public.living_film_pairs(pair_id,owner_id,expires_at) values(pair,owner,issued+interval '5 minutes') on conflict do nothing;
    if found then return jsonb_build_object('status','approved'); end if;
    return jsonb_build_object('status','unavailable');

  elsif op='redeem' then
    device:=(args->>'deviceId')::uuid; token:=args->>'tokenHash';
    if device is null or token is null or token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('status','invalid'); end if;
    select * into p from public.living_film_pairs x where x.pair_id=pair;
    if not found then return jsonb_build_object('status','pending'); end if;
    owner:=p.owner_id;
    perform pg_advisory_xact_lock(hashtextextended('living-film:owner:'||owner::text,0));
    now_at:=clock_timestamp();
    if (select count(*) from public.living_film_devices x where x.owner_id=owner and x.expires_at>now_at and x.revoked_at is null)>=5 then return jsonb_build_object('status','limited'); end if;
    update public.living_film_pairs x set consumed_at=now_at where x.pair_id=pair and x.owner_id=owner and x.expires_at>now_at and x.consumed_at is null;
    if not found then return jsonb_build_object('status','expired'); end if;
    expires:=now_at+interval '24 hours';
    insert into public.living_film_devices(id,owner_id,token_hash,created_at,expires_at) values(device,owner,token,now_at,expires);
    return jsonb_build_object('status','paired','deviceId',device,'expiresAt',floor(extract(epoch from expires)*1000)::bigint);

  elsif op='list' then
    select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'createdAt',floor(extract(epoch from x.created_at)*1000)::bigint,'expiresAt',floor(extract(epoch from x.expires_at)*1000)::bigint) order by x.created_at desc),'[]'::jsonb)
    into result from public.living_film_devices x where x.owner_id=owner and x.expires_at>now_at and x.revoked_at is null;
    return jsonb_build_object('status','ok','devices',result);

  elsif op='revoke' then
    device:=(args->>'deviceId')::uuid;
    update public.living_film_devices x set revoked_at=now_at where x.id=device and x.owner_id=owner and x.revoked_at is null;
    if not found then return jsonb_build_object('status','unavailable'); end if;
    update public.living_film_jobs x set status='canceled' where x.device_id=device and x.owner_id=owner and x.status='queued';
    return jsonb_build_object('status','revoked');

  elsif op='queue' then
    device:=(args->>'deviceId')::uuid; job:=(args->>'id')::uuid;
    source:=args->>'sourcePath'; size_bytes:=(args->>'sourceSize')::bigint; mime:=args->>'sourceMime'; brief:=args->'brief'; requested:=(args->>'requestedAt')::bigint;
    if device is null or job is null or requested is null or source is null or length(source)>1500
      or size_bytes is null or size_bytes<=0 or size_bytes>314572800 or mime is null or mime not in ('video/mp4','video/webm','video/quicktime')
      or not starts_with(source,'haggs/u-'||owner::text||'/') or source !~ '^[a-zA-Z0-9_./-]+$'
      or source ~ '(^|/)[.]{1,2}(/|$)' or source like '%//%'
      or jsonb_typeof(brief) is distinct from 'object' or octet_length(brief::text)>5000
      then return jsonb_build_object('status','invalid'); end if;
    perform pg_advisory_xact_lock(hashtextextended('living-film:owner:'||owner::text,0));
    select * into d from public.living_film_devices x where x.id=device and x.owner_id=owner for update;
    if not found or d.revoked_at is not null or d.expires_at<=clock_timestamp() then return jsonb_build_object('status','unavailable'); end if;
    now_at:=clock_timestamp();
    select * into j from public.living_film_jobs x where x.id=job;
    if found then
      if j.owner_id<>owner or j.device_id<>device or j.source_path<>source or j.source_size<>size_bytes or j.source_mime<>mime or j.brief<>brief or j.requested_ms<>requested then return jsonb_build_object('status','unavailable'); end if;
      return jsonb_build_object('status',case when j.status='queued' and j.expires_at<=now_at then 'expired' else j.status end,'id',j.id,'expiresAt',floor(extract(epoch from j.expires_at)*1000)::bigint);
    end if;
    if to_timestamp(requested/1000.0)<now_at-interval '10 minutes' or to_timestamp(requested/1000.0)>now_at+interval '1 minute' then return jsonb_build_object('status','expired'); end if;
    delete from public.living_film_jobs where expires_at<now_at-interval '1 day';
    if (select count(*) from public.living_film_jobs x where x.owner_id=owner and x.status='queued' and x.expires_at>now_at)>=8 or
       (select count(*) from public.living_film_jobs x where x.owner_id=owner and x.created_at>now_at-interval '1 hour')>=20
       then return jsonb_build_object('status','limited'); end if;
    expires:=least(now_at+interval '10 minutes',d.expires_at);
    insert into public.living_film_jobs(id,owner_id,device_id,source_path,source_size,source_mime,brief,requested_ms,expires_at)
    values(job,owner,device,source,size_bytes,mime,brief,requested,expires) on conflict do nothing;
    if not found then return jsonb_build_object('status','unavailable'); end if;
    return jsonb_build_object('status','queued','id',job,'expiresAt',floor(extract(epoch from expires)*1000)::bigint);

  elsif op in ('status','cancel') then
    job:=(args->>'id')::uuid;
    if op='cancel' then
      update public.living_film_jobs x set status='canceled' where x.id=job and x.owner_id=owner and x.status='queued';
    end if;
    select * into j from public.living_film_jobs x where x.id=job and x.owner_id=owner;
    if not found then return jsonb_build_object('status','unavailable'); end if;
    return jsonb_build_object('status',case when j.status='queued' and j.expires_at<=now_at then 'expired' else j.status end,'id',j.id,'expiresAt',floor(extract(epoch from j.expires_at)*1000)::bigint);

  elsif op in ('poll','claim') then
    token:=args->>'tokenHash';
    if token is null or token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('status','unauthorized'); end if;
    if op='claim' then
      -- Lock same row as revocation, preventing an unclaimed job from being released after revoke.
      select * into d from public.living_film_devices x where x.token_hash=token for update;
    else select * into d from public.living_film_devices x where x.token_hash=token; end if;
    if not found or d.revoked_at is not null or d.expires_at<=clock_timestamp() then return jsonb_build_object('status','unauthorized'); end if;
    now_at:=clock_timestamp();
    if op='poll' then
      select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'expiresAt',floor(extract(epoch from x.expires_at)*1000)::bigint,'brief',x.brief) order by x.created_at),'[]'::jsonb)
      into result from (select y.* from public.living_film_jobs y where y.owner_id=d.owner_id and y.device_id=d.id and y.status='queued' and y.expires_at>now_at order by y.created_at limit 8) x;
      return jsonb_build_object('status','ok','jobs',result);
    end if;
    job:=(args->>'id')::uuid;
    update public.living_film_jobs x set status='claimed',claimed_at=now_at
      where x.id=job and x.status='queued' and x.expires_at>now_at and x.owner_id=d.owner_id and x.device_id=d.id
      returning x.* into j;
    if not found then return jsonb_build_object('status','unavailable'); end if;
    return jsonb_build_object('status','claimed','ownerId',j.owner_id,'sourcePath',j.source_path,'sourceSize',j.source_size,'sourceMime',j.source_mime);
  end if;
  return jsonb_build_object('status','invalid');
end $$;
revoke all on function public.living_film_desktop(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.living_film_desktop(text,jsonb,text) to anon,authenticated;
