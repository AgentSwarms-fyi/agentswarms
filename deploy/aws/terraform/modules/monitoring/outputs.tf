output "alarms" {
  description = "The alarms' names."
  value       = concat([for a in aws_cloudwatch_metric_alarm.this : a.alarm_name], [aws_cloudwatch_metric_alarm.errors.alarm_name], aws_cloudwatch_metric_alarm.fargate[*].alarm_name)
}

output "dashboard_url" {
  value = "https://${data.aws_region.this.region}.console.aws.amazon.com/cloudwatch/home?region=${data.aws_region.this.region}#dashboards/dashboard/${aws_cloudwatch_dashboard.this.dashboard_name}"
}
