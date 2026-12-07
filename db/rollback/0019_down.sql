begin;
drop trigger if exists knowledge_defaults on kmc.knowledge_docs;
drop function if exists kmc.knowledge_defaults();
delete from kmc_meta.migrations where name = '0019_knowledge_domain_defaults.sql';
commit;
