output "vpc_id" {
  value = aws_vpc.this.id
}

output "vpc_cidr" {
  value = aws_vpc.this.cidr_block
}

output "azs" {
  value = local.azs
}

output "public_subnet_ids" {
  value = aws_subnet.public[*].id
}

# With their way out: whatever is given these subnets waits for the NAT, its
# route and S3's endpoint. Given the bare ids, services started first, could not
# pull their images, and ECS stopped trying.
output "app_subnet_ids" {
  value = aws_subnet.app[*].id
  depends_on = [
    aws_route_table_association.app,
    aws_nat_gateway.this,
    aws_autoscaling_group.nat,
    aws_vpc_endpoint.s3,
  ]
}

output "nat_autoscaling_groups" {
  description = "One group of one NAT instance each; none where AWS's NAT gateways do it."
  value       = aws_autoscaling_group.nat[*].name
}

output "sandbox_subnet_ids" {
  value      = aws_subnet.sandbox[*].id
  depends_on = [aws_route_table_association.sandbox, aws_vpc_endpoint.interface, aws_vpc_endpoint.s3]
}

output "sandbox_subnet_cidrs" {
  value = aws_subnet.sandbox[*].cidr_block
}

output "data_subnet_ids" {
  value = aws_subnet.data[*].id
}

output "s3_prefix_list_id" {
  description = "The S3 gateway endpoint's prefix list, for security group rules."
  value       = aws_vpc_endpoint.s3.prefix_list_id
}

# Keyed by a name known at plan time, so a caller can for_each over it before
# the group exists: a count on whether its id is null cannot be planned on a
# first apply (found rehearsing on AWS Emulator, R484).
output "endpoints_security_groups" {
  description = "The interface endpoints' security group as { endpoints = id }, or {} without interface endpoints."
  value       = length(aws_security_group.endpoints) > 0 ? { endpoints = aws_security_group.endpoints[0].id } : {}
}
