/**
 * Trust Engine — command evaluation for Kiro Auto-Accept Enhancer.
 * CommonJS module. All matching is case-insensitive.
 */

const DEFAULT_BANNED_COMMANDS = {
  filesystem: [
    "rm -rf", "rm -r /", "rm -fr", "rmdir /s /q", "del /s /q C:\\",
    "Remove-Item -Recurse -Force", "shred", "wipe"
  ],
  privilege: [
    "sudo", "chmod 777", "chmod -R 777", "chown -R", "passwd",
    "visudo", "su -", "runas /user:Administrator"
  ],
  codeExecution: [
    "eval(", "eval ", "exec(", "curl | sh", "curl | bash", "wget | sh", "wget | bash",
    "bash -c", "sh -c", "python -c", "node -e",
    "powershell -Command", "powershell -EncodedCommand", "iex(", "Invoke-Expression"
  ],
  disk: [
    "> /dev/", "mkfs", "dd if=", "fdisk", "parted", "format C:", "diskpart"
  ],
  resourceExhaustion: [
    ":(){ :|:& };:", "fork()", "while true", "yes >", "cat /dev/urandom"
  ],
  databaseSQL: [
    "DROP DATABASE", "DROP TABLE", "DROP SCHEMA", "TRUNCATE TABLE",
    "DELETE FROM", "DROP INDEX", "DROP VIEW", "DROP FUNCTION",
    "DROP PROCEDURE", "DROP TRIGGER", "ALTER TABLE DROP",
    "GRANT ALL", "REVOKE ALL"
  ],
  databaseCLI: [
    "dropdb", "dropuser", "pg_drop", "mysqladmin drop",
    'mongo --eval "db.dropDatabase"', 'mongosh --eval "db.dropDatabase"',
    "redis-cli FLUSHALL", "redis-cli FLUSHDB", "redis-cli DEL",
    "redis-cli SHUTDOWN", 'cqlsh -e "DROP"'
  ],
  aws: [
    "aws s3 rm", "aws s3 rb", "aws s3api delete",
    "aws ec2 terminate-instances", "aws ec2 delete",
    "aws rds delete-db", "aws rds stop-db",
    "aws cloudformation delete-stack", "aws lambda delete-function",
    "aws iam delete", "aws dynamodb delete-table",
    "aws sqs delete-queue", "aws sns delete-topic",
    "aws ecs delete", "aws eks delete", "aws elasticache delete",
    "aws route53 delete", "aws cognito-idp delete",
    "aws secretsmanager delete", "aws kms disable-key",
    "aws kms schedule-key-deletion", "aws organizations leave-organization",
    "aws sts assume-role"
  ],
  gcloud: [
    "gcloud projects delete", "gcloud compute instances delete",
    "gcloud sql instances delete", "gcloud container clusters delete",
    "gcloud functions delete", "gcloud run services delete",
    "gcloud pubsub topics delete", "gcloud storage rm",
    "gcloud firestore databases delete", "gcloud iam service-accounts delete",
    "gcloud secrets delete"
  ],
  azure: [
    "az group delete", "az vm delete", "az sql db delete",
    "az sql server delete", "az storage account delete",
    "az storage blob delete", "az aks delete", "az functionapp delete",
    "az webapp delete", "az cosmosdb delete", "az keyvault delete",
    "az network vnet delete", "az ad app delete", "az role assignment delete"
  ],
  iac: [
    "terraform destroy", "terraform state rm", "terraform taint",
    "terraform force-unlock", "pulumi destroy", "pulumi stack rm",
    "cdk destroy", "sam delete", "serverless remove",
    "helm uninstall", "helm delete"
  ],
  containers: [
    "docker rm -f", "docker rmi -f", "docker system prune -a",
    "docker volume rm", "docker network rm",
    "docker stop $(docker ps -aq)", "docker rm $(docker ps -aq)",
    "kubectl delete namespace", "kubectl delete deployment",
    "kubectl delete pod", "kubectl delete service",
    "kubectl delete pvc", "kubectl delete node",
    "kubectl drain", "kubectl cordon", "docker-compose down -v"
  ],
  vcs: [
    "git reset --hard", "git clean -fd", "git push --force",
    "git push -f", "git rebase", "git stash drop", "git stash clear",
    "git branch -D", "git checkout -- .", "git restore --staged",
    "git filter-branch"
  ],
  packageManager: [
    "npm audit fix --force", "npm cache clean --force",
    "pip uninstall -y", "pip install --force-reinstall",
    "gem cleanup", "cargo clean", "composer remove",
    "brew cleanup --prune=all"
  ],
  hosting: [
    "heroku apps:destroy", "heroku pg:reset",
    "vercel remove", "vercel rm", "netlify sites:delete",
    "firebase projects:delete", "firebase firestore:delete",
    "firebase database:remove", "fly apps destroy", "railway delete"
  ],
  network: [
    "nc -e", "ncat -e", "socat", "ssh -R", "ssh -D",
    "scp * remote:", "rsync --delete", "iptables -F",
    "ufw disable", "netsh advfirewall set allprofiles state off"
  ],
  windows: [
    'Remove-Item -Path "C:\\Windows"', "Stop-Process -Force",
    "Set-MpPreference", "Remove-PSDrive", "reg delete",
    "bcdedit", "DISM /Online /Cleanup-Image",
    "taskkill /F /IM", "net stop", "sc delete"
  ]
};

/**
 * Flatten all category arrays into a single array.
 */
function flattenBannedCommands(categorizedObj) {
  const result = [];
  for (const key of Object.keys(categorizedObj)) {
    for (const cmd of categorizedObj[key]) {
      result.push(cmd);
    }
  }
  return result;
}

/**
 * Returns true if commandText matches any pattern in bannedList (case-insensitive substring).
 */
function isCommandDenied(commandText, bannedList) {
  const lower = commandText.toLowerCase();
  return bannedList.some(pattern => lower.includes(pattern.toLowerCase()));
}

/**
 * Returns true if commandText matches a trusted pattern:
 *  - Exact "*" → trust all
 *  - Ends with "*" → prefix match
 *  - Otherwise → substring match
 * All matching is case-insensitive.
 */
function isCommandTrusted(commandText, trustedList) {
  const lower = commandText.toLowerCase();
  return trustedList.some(pattern => {
    if (pattern === '*') return true;
    if (pattern.endsWith('*')) {
      const prefix = pattern.slice(0, -1).toLowerCase();
      return lower.startsWith(prefix);
    }
    return lower.includes(pattern.toLowerCase());
  });
}

/**
 * Evaluate a command: returns 'allow' | 'deny' | 'unknown'.
 *  1. Empty → 'deny'
 *  2. Banned → 'deny'
 *  3. Trusted → 'allow'
 *  4. Otherwise → 'deny' (default-deny)
 */
function evaluateCommand(commandText, bannedList, trustedList) {
  if (!commandText || commandText.trim() === '') return 'deny';
  if (isCommandDenied(commandText, bannedList)) return 'deny';
  if (isCommandTrusted(commandText, trustedList)) return 'allow';
  return 'deny';
}

module.exports = {
  DEFAULT_BANNED_COMMANDS,
  flattenBannedCommands,
  isCommandDenied,
  isCommandTrusted,
  evaluateCommand
};